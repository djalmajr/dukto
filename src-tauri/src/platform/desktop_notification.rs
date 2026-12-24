//! Desktop notifications that show the window when they are clicked.
//!
//! The notification plugin does not report clicks, so Linux and Windows talk to
//! the system here. The Linux part also builds in the macOS tests, because it
//! only needs a D-Bus peer.

#[cfg(any(target_os = "linux", all(test, target_os = "macos")))]
pub use server::show;
#[cfg(target_os = "windows")]
pub use toast::show;

#[cfg(any(target_os = "linux", all(test, target_os = "macos")))]
mod server {
    use std::collections::HashMap;
    use std::time::Duration;

    use futures_util::StreamExt;
    use tauri::{AppHandle, Runtime};
    use tokio::sync::{oneshot, Mutex};
    use zbus::zvariant::Value;
    use zbus::{Connection, MatchRule, MessageStream};

    use crate::notifications::Message;
    use crate::platform::desktop_lifecycle::show_main_window_from_notification;
    use crate::transfer::server::REQUEST_TIMEOUT;

    const SERVICE: &str = "org.freedesktop.Notifications";
    const PATH: &str = "/org/freedesktop/Notifications";
    /// The product name. The packages install `Dukto.desktop` and `dukto.png`.
    const APP_NAME: &str = "Dukto";
    const DESKTOP_ENTRY: &str = "Dukto";
    const ICON: &str = "dukto";
    const DEFAULT_ACTION: &str = "default";
    const SERVER_DECIDES_WHEN_IT_EXPIRES: i32 = -1;
    /// In milliseconds. Some servers hide a notification after a few seconds,
    /// while the request can still be answered.
    const REQUEST_EXPIRES: i32 = REQUEST_TIMEOUT.as_millis() as i32;
    const CALL_TIMEOUT: Duration = Duration::from_secs(25);

    /// Shared by all notifications and kept open: GNOME removes the
    /// notifications of an app that leaves the bus.
    static SESSION: Mutex<Option<Connection>> = Mutex::const_new(None);

    #[cfg_attr(test, allow(dead_code))]
    async fn session() -> zbus::Result<Connection> {
        let mut session = SESSION.lock().await;
        if let Some(connection) = &*session {
            return Ok(connection.clone());
        }
        let connection = zbus::connection::Builder::session()?
            .method_timeout(CALL_TIMEOUT)
            .build()
            .await?;
        *session = Some(connection.clone());
        Ok(connection)
    }

    async fn call<B, T>(connection: &Connection, method: &str, body: &B) -> zbus::Result<T>
    where
        B: serde::Serialize + zbus::zvariant::DynamicType,
        T: serde::de::DeserializeOwned + zbus::zvariant::Type,
    {
        connection
            .call_method(Some(SERVICE), PATH, Some(SERVICE), method, body)
            .await?
            .body()
            .deserialize()
    }

    enum Signal {
        Token(String),
        Clicked,
        Closed,
    }

    /// Reads a signal, unless it is about another notification or action.
    fn read_signal(message: &zbus::Message, id: u32) -> Option<Signal> {
        let header = message.header();
        let body = message.body();
        let text = || {
            let (signal_id, text) = body.deserialize::<(u32, String)>().ok()?;
            (signal_id == id).then_some(text)
        };
        match header.member()?.as_str() {
            "ActivationToken" => text().map(Signal::Token),
            "ActionInvoked" => (text()? == DEFAULT_ACTION).then_some(Signal::Clicked),
            "NotificationClosed" => {
                let (signal_id, _reason) = body.deserialize::<(u32, u32)>().ok()?;
                (signal_id == id).then_some(Signal::Closed)
            }
            _ => None,
        }
    }

    /// Show the notification and wait for clicks on it. The wait ends with the
    /// request, with the notification, or with the server that shows it.
    async fn show_and_wait(
        connection: &Connection,
        message: &Message,
        open_label: &str,
        ended: Option<oneshot::Receiver<()>>,
        clicked: impl Fn(Option<String>),
    ) -> zbus::Result<()> {
        // Some servers without actions show a dialog when they get one.
        let has_actions = call::<_, Vec<String>>(connection, "GetCapabilities", &())
            .await
            .is_ok_and(|capabilities| capabilities.iter().any(|name| name == "actions"));

        // Both start before the notification, so that no signal is lost.
        let signals = MatchRule::builder()
            .msg_type(zbus::message::Type::Signal)
            .sender(SERVICE)?
            .path(PATH)?
            .interface(SERVICE)?
            .build();
        let mut signals = MessageStream::for_match_rule(signals, connection, None).await?;
        // A new server starts counting again, so the ID may belong to another
        // notification there.
        let server_changes = MatchRule::builder()
            .msg_type(zbus::message::Type::Signal)
            .sender("org.freedesktop.DBus")?
            .interface("org.freedesktop.DBus")?
            .member("NameOwnerChanged")?
            .add_arg(SERVICE)?
            .build();
        let mut server_changes =
            MessageStream::for_match_rule(server_changes, connection, None).await?;

        let is_request = ended.is_some();
        let ended = async {
            match ended {
                // The sender is only ever dropped.
                Some(ended) => drop(ended.await),
                None => std::future::pending().await,
            }
        };
        tokio::pin!(ended);
        if futures_util::poll!(&mut ended).is_ready() {
            return Ok(());
        }

        let actions: &[&str] = if has_actions {
            &[DEFAULT_ACTION, open_label]
        } else {
            &[]
        };
        let hints = HashMap::from([("desktop-entry", Value::from(DESKTOP_ENTRY))]);
        let expires = if is_request {
            REQUEST_EXPIRES
        } else {
            SERVER_DECIDES_WHEN_IT_EXPIRES
        };
        let id: u32 = call(
            connection,
            "Notify",
            &(
                APP_NAME,
                0_u32,
                ICON,
                &message.title,
                &message.body,
                actions,
                hints,
                expires,
            ),
        )
        .await?;
        if !has_actions && !is_request {
            return Ok(());
        }

        let mut token = None;
        loop {
            tokio::select! {
                // A click that came just before the end still counts.
                biased;
                signal = signals.next() => {
                    let Some(Ok(signal)) = signal else {
                        return Ok(());
                    };
                    match read_signal(&signal, id) {
                        Some(Signal::Token(received)) => token = Some(received),
                        Some(Signal::Clicked) => clicked(token.take()),
                        Some(Signal::Closed) => return Ok(()),
                        None => {}
                    }
                }
                _ = server_changes.next() => return Ok(()),
                () = &mut ended => return call(connection, "CloseNotification", &id).await,
            }
        }
    }

    /// Show a notification in the background. `ended` resolves when the request
    /// it is about ends, and takes the notification away.
    pub fn show<R: Runtime>(
        app: &AppHandle<R>,
        message: Message,
        open_label: &'static str,
        ended: Option<oneshot::Receiver<()>>,
    ) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            #[cfg(test)]
            let connection = Ok(super::test_support::connection(&app));
            #[cfg(not(test))]
            let connection = session().await;
            let shown = match connection {
                Ok(connection) => {
                    show_and_wait(&connection, &message, open_label, ended, |token| {
                        show_main_window_from_notification(&app, token);
                    })
                    .await
                }
                Err(error) => Err(error),
            };
            if let Err(error) = shown {
                tracing::warn!(%error, "Could not show or remove the notification");
                // Keep a working connection, because GNOME follows it.
                if matches!(error, zbus::Error::InputOutput(_)) {
                    *SESSION.lock().await = None;
                }
            }
        });
    }
}

#[cfg(target_os = "windows")]
mod toast {
    use tauri::{AppHandle, Runtime};
    use tauri_winrt_notification::{Duration, Toast};

    use super::is_build_folder;
    use crate::notifications::Message;
    use crate::platform::desktop_lifecycle::show_main_window_from_notification;

    /// Show a notification that looks like the ones of the plugin. Windows
    /// calls the handler only while the app runs. A request waits for an answer,
    /// so its notification stays on the screen for longer.
    pub fn show<R: Runtime>(
        app: &AppHandle<R>,
        message: Message,
        is_request: bool,
    ) -> Result<(), String> {
        let exe = tauri::utils::platform::current_exe().map_err(|error| error.to_string())?;
        let app_id = if exe.parent().is_some_and(is_build_folder) {
            Toast::POWERSHELL_APP_ID
        } else {
            app.config().identifier.as_str()
        };
        let clicked = app.clone();
        Toast::new(app_id)
            .title(&message.title)
            .text1("")
            .text2(&message.body)
            .sound(None)
            .duration(if is_request {
                Duration::Long
            } else {
                Duration::Short
            })
            .on_activated(move |_| {
                show_main_window_from_notification(&clicked, None);
                Ok(())
            })
            .show()
            .map_err(|error| error.to_string())
    }
}

/// Only the installer registers the app ID. Without it, Windows shows nothing.
#[cfg(any(target_os = "windows", test))]
fn is_build_folder(folder: &std::path::Path) -> bool {
    folder.ends_with("target/debug") || folder.ends_with("target/release")
}

#[cfg(all(test, any(target_os = "linux", target_os = "macos")))]
pub(crate) mod test_support {
    use std::collections::HashMap;
    use std::os::unix::net::UnixStream;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use tauri::{AppHandle, Manager, Runtime};
    use zbus::zvariant::OwnedValue;
    use zbus::Connection;

    use crate::platform::desktop_lifecycle::test_support::ShownWindows;

    const SERVICE: &str = "org.freedesktop.Notifications";
    const PATH: &str = "/org/freedesktop/Notifications";

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub(crate) enum Call {
        Notify {
            id: u32,
            app_name: String,
            icon: String,
            title: String,
            body: String,
            actions: Vec<String>,
            desktop_entry: Option<String>,
            expires: i32,
        },
        Close(u32),
    }

    /// Managed by a test app to use a test server instead of the session bus.
    pub(crate) struct Bus(Connection);

    pub(super) fn connection<R: Runtime>(app: &AppHandle<R>) -> Connection {
        app.state::<Bus>().0.clone()
    }

    struct Notifications {
        calls: Arc<Mutex<Vec<Call>>>,
        capabilities: Vec<String>,
        delay: Duration,
        fails: bool,
    }

    #[zbus::interface(name = "org.freedesktop.Notifications")]
    impl Notifications {
        fn get_capabilities(&self) -> Vec<String> {
            self.capabilities.clone()
        }

        #[allow(clippy::too_many_arguments)]
        fn notify(
            &self,
            app_name: String,
            _replaces: u32,
            icon: String,
            title: String,
            body: String,
            actions: Vec<String>,
            hints: HashMap<String, OwnedValue>,
            expires: i32,
        ) -> zbus::fdo::Result<u32> {
            std::thread::sleep(self.delay);
            if self.fails {
                return Err(zbus::fdo::Error::Failed("no space".into()));
            }
            let mut calls = self.calls.lock().unwrap();
            let id = 7 + calls.len() as u32;
            calls.push(Call::Notify {
                id,
                app_name,
                icon,
                title,
                body,
                actions,
                desktop_entry: hints
                    .get("desktop-entry")
                    .and_then(|entry| <&str>::try_from(entry).ok())
                    .map(str::to_owned),
                expires,
            });
            Ok(id)
        }

        fn close_notification(&self, id: u32) {
            self.calls.lock().unwrap().push(Call::Close(id));
        }
    }

    /// A notification server on the other end of a private D-Bus connection.
    pub(crate) struct Server {
        connection: Connection,
        calls: Arc<Mutex<Vec<Call>>>,
    }

    impl Server {
        pub(crate) async fn start<R: Runtime>(app: &AppHandle<R>) -> Self {
            Self::with(app, &["body", "actions"], Duration::ZERO, false).await
        }

        pub(crate) async fn with<R: Runtime>(
            app: &AppHandle<R>,
            capabilities: &[&str],
            delay: Duration,
            fails: bool,
        ) -> Self {
            let calls = Arc::new(Mutex::new(Vec::new()));
            let (ours, theirs) = UnixStream::pair().unwrap();
            let server = zbus::connection::Builder::unix_stream(theirs)
                .server(zbus::Guid::generate())
                .unwrap()
                .p2p()
                .serve_at(
                    PATH,
                    Notifications {
                        calls: calls.clone(),
                        capabilities: capabilities.iter().map(|&name| name.into()).collect(),
                        delay,
                        fails,
                    },
                )
                .unwrap()
                .build();
            let client = zbus::connection::Builder::unix_stream(ours).p2p().build();
            let (connection, client) = tokio::try_join!(server, client).unwrap();
            app.manage(Bus(client));
            app.manage(ShownWindows::default());
            Self { connection, calls }
        }

        pub(crate) fn calls(&self) -> Vec<Call> {
            self.calls.lock().unwrap().clone()
        }

        pub(crate) fn shown(&self) -> Vec<(u32, String, String)> {
            self.calls()
                .into_iter()
                .filter_map(|call| match call {
                    Call::Notify {
                        id, title, body, ..
                    } => Some((id, title, body)),
                    Call::Close(_) => None,
                })
                .collect()
        }

        pub(crate) fn closed(&self) -> Vec<u32> {
            self.calls()
                .into_iter()
                .filter_map(|call| match call {
                    Call::Close(id) => Some(id),
                    Call::Notify { .. } => None,
                })
                .collect()
        }

        pub(crate) async fn click(&self, id: u32) {
            self.signal("ActionInvoked", &(id, "default")).await;
        }

        pub(crate) async fn signal<B>(&self, name: &str, body: &B)
        where
            B: serde::Serialize + zbus::zvariant::DynamicType,
        {
            self.connection
                .emit_signal(None::<&str>, PATH, SERVICE, name, body)
                .await
                .unwrap();
        }

        pub(crate) async fn disconnect(self) {
            self.connection.close().await.unwrap();
        }

        /// What the bus says when the server stops or another one starts.
        pub(crate) async fn change_owner(&self) {
            const BUS: &str = "org.freedesktop.DBus";
            let signal = zbus::Message::signal("/org/freedesktop/DBus", BUS, "NameOwnerChanged")
                .unwrap()
                .sender(BUS)
                .unwrap()
                .build(&(SERVICE, ":1.5", ""))
                .unwrap();
            self.connection.send(&signal).await.unwrap();
        }
    }

    pub(crate) async fn wait_until(what: &str, condition: impl Fn() -> bool) {
        tokio::time::timeout(Duration::from_secs(20), async {
            while !condition() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("timed out waiting: {what}"));
    }

    /// Leaves time for something that should not happen.
    pub(crate) async fn settle() {
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
}

#[cfg(all(test, any(target_os = "linux", target_os = "macos")))]
mod tests {
    use std::time::Duration;

    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::Manager;
    use tokio::sync::oneshot;

    use super::test_support::{settle, wait_until, Call, Server};
    use super::*;
    use crate::notifications::Message;
    use crate::platform::desktop_lifecycle::test_support::ShownWindows;

    fn app() -> tauri::App<MockRuntime> {
        mock_builder()
            .build(mock_context(noop_assets()))
            .expect("failed to build the mock app")
    }

    fn message(title: &str) -> Message {
        Message {
            title: title.into(),
            body: "1 item from Ana@lab".into(),
        }
    }

    fn shown_tokens(app: &tauri::App<MockRuntime>) -> Vec<Option<String>> {
        app.state::<ShownWindows>().0.lock().unwrap().clone()
    }

    async fn show_one(
        app: &tauri::App<MockRuntime>,
        server: &Server,
        ended: Option<oneshot::Receiver<()>>,
    ) -> u32 {
        let before = server.shown().len();
        show(app.handle(), message("one"), "Open Dukto", ended);
        wait_until("the notification", || server.shown().len() > before).await;
        server.shown().last().unwrap().0
    }

    /// Every waiting task holds a clone of the app handle and of the request.
    async fn wait_until_released(request: &mut oneshot::Sender<()>) {
        tokio::time::timeout(Duration::from_secs(20), request.closed())
            .await
            .expect("the wait did not end");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn notification_has_the_default_action_and_the_identity_of_the_package() {
        let app = app();
        let server = Server::start(app.handle()).await;
        let id = show_one(&app, &server, None).await;
        assert_eq!(
            server.calls(),
            [Call::Notify {
                id,
                app_name: "Dukto".into(),
                icon: "dukto".into(),
                title: "one".into(),
                body: "1 item from Ana@lab".into(),
                actions: vec!["default".into(), "Open Dukto".into()],
                desktop_entry: Some("Dukto".into()),
                expires: -1,
            }]
        );
        // The bundler names the desktop file after the product.
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(config["productName"], "Dukto");
        assert_eq!(env!("CARGO_PKG_NAME"), "dukto");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn click_shows_the_window_with_the_token_of_the_server() {
        let app = app();
        let server = Server::start(app.handle()).await;
        let id = show_one(&app, &server, None).await;

        server.signal("ActivationToken", &(id + 1, "other")).await;
        server.click(id + 1).await;
        server.signal("ActionInvoked", &(id, "unknown")).await;
        settle().await;
        assert!(shown_tokens(&app).is_empty());

        server.signal("ActivationToken", &(id, "token")).await;
        server.click(id).await;
        wait_until("the window", || shown_tokens(&app).len() == 1).await;
        // A server may keep the notification after a click.
        server.click(id).await;
        wait_until("the window again", || shown_tokens(&app).len() == 2).await;
        assert_eq!(shown_tokens(&app), [Some("token".to_owned()), None]);
        assert!(server.closed().is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn request_stays_for_as_long_as_it_can_be_answered() {
        let app = app();
        let server = Server::start(app.handle()).await;
        let (_request, ended) = oneshot::channel();
        show_one(&app, &server, Some(ended)).await;
        let expires = match &server.calls()[0] {
            Call::Notify { expires, .. } => *expires,
            Call::Close(_) => panic!("the notification was closed"),
        };
        assert_eq!(expires, 60_000);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn each_request_removes_only_its_own_notification() {
        let app = app();
        let server = Server::start(app.handle()).await;
        let (first, first_ended) = oneshot::channel();
        let (second, second_ended) = oneshot::channel();
        let one = show_one(&app, &server, Some(first_ended)).await;
        let two = show_one(&app, &server, Some(second_ended)).await;
        assert_ne!(one, two);
        settle().await;
        assert!(server.closed().is_empty());

        drop(second);
        wait_until("the second to close", || !server.closed().is_empty()).await;
        settle().await;
        assert_eq!(server.closed(), [two]);
        server.click(two).await;
        server.click(one).await;
        wait_until("the window", || !shown_tokens(&app).is_empty()).await;
        settle().await;
        assert_eq!(shown_tokens(&app).len(), 1);

        drop(first);
        wait_until("the first to close", || server.closed().len() == 2).await;
        assert_eq!(server.closed(), [two, one]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn request_that_ends_while_the_server_is_slow_leaves_nothing_behind() {
        let app = app();
        let server = Server::with(
            app.handle(),
            &["actions"],
            Duration::from_millis(400),
            false,
        )
        .await;
        let (request, ended) = oneshot::channel();
        show(app.handle(), message("slow"), "Open Dukto", Some(ended));
        tokio::time::sleep(Duration::from_millis(150)).await;
        drop(request);
        wait_until("the notification to close", || !server.closed().is_empty()).await;
        assert_eq!(server.closed(), [server.shown()[0].0]);

        let (request, ended) = oneshot::channel();
        drop(request);
        show(app.handle(), message("late"), "Open Dukto", Some(ended));
        tokio::time::sleep(Duration::from_millis(600)).await;
        assert_eq!(server.shown().len(), 1);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn wait_ends_when_the_person_closes_the_notification() {
        let app = app();
        let server = Server::start(app.handle()).await;
        let (mut request, ended) = oneshot::channel();
        let id = show_one(&app, &server, Some(ended)).await;
        server.signal("NotificationClosed", &(id + 1, 2_u32)).await;
        settle().await;
        assert!(!request.is_closed());
        server.signal("NotificationClosed", &(id, 2_u32)).await;
        wait_until_released(&mut request).await;
        drop(request);
        settle().await;
        assert!(server.closed().is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn wait_ends_when_the_server_goes_away() {
        let app = app();
        let server = Server::start(app.handle()).await;
        let (mut request, ended) = oneshot::channel();
        show_one(&app, &server, Some(ended)).await;
        server.change_owner().await;
        wait_until_released(&mut request).await;
        drop(request);
        settle().await;
        // The same ID may belong to another app in the next server.
        assert!(server.closed().is_empty());

        let (mut request, ended) = oneshot::channel();
        show_one(&app, &server, Some(ended)).await;
        server.disconnect().await;
        wait_until_released(&mut request).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn server_without_actions_gets_none_and_still_removes_requests() {
        let app = app();
        let server = Server::with(app.handle(), &["body"], Duration::ZERO, false).await;
        let (request, ended) = oneshot::channel();
        let id = show_one(&app, &server, Some(ended)).await;
        let calls = server.calls();
        assert!(matches!(&calls[0], Call::Notify { actions, .. } if actions.is_empty()));
        drop(request);
        wait_until("the notification to close", || server.closed() == [id]).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn refused_notification_ends_the_wait() {
        let app = app();
        let _server = Server::with(app.handle(), &["actions"], Duration::ZERO, true).await;
        let (mut request, ended) = oneshot::channel();
        show(app.handle(), message("one"), "Open Dukto", Some(ended));
        wait_until_released(&mut request).await;
    }

    #[test]
    fn only_build_folders_go_without_the_app_id() {
        for folder in ["/dukto/target/debug", "/dukto/target/release"] {
            assert!(is_build_folder(folder.as_ref()), "{folder}");
        }
        for folder in [
            "/Programs/Dukto",
            "/target/debug/app",
            "/dukto/mytarget/debug",
        ] {
            assert!(!is_build_folder(folder.as_ref()), "{folder}");
        }
    }
}
