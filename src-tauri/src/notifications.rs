//! System notifications for incoming and received transfers.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::plugin::PermissionState;
use tauri::{AppHandle, Manager, RunEvent, Runtime, WindowEvent};
use tauri_plugin_notification::Notification;
use tokio::sync::oneshot;

use crate::native_text::native_text;
use crate::platform::android_background::{self, Call};
use crate::state::app_state::AppState;
use crate::state::device::DeviceIdentity;

const MAIN_WINDOW: &str = "main";
const MAX_NAME_CHARS: usize = 64;

/// Focus reported by the event loop. Android has no way to ask for it. Windows
/// gives it to the web view, so asking the window always says no. An app may
/// open in the background on Windows, but not on Android.
static FOCUSED: AtomicBool = AtomicBool::new(!cfg!(target_os = "windows"));

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotificationKind {
    Incoming,
    Received,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub title: String,
    pub body: String,
}

pub fn should_notify(enabled: bool, focused: bool) -> bool {
    enabled && !focused
}

/// Invisible characters that can reorder the text around them.
fn is_direction_mark(character: char) -> bool {
    matches!(
        character,
        '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
    )
}

/// Not allowed in XML, which Windows uses for notifications.
fn is_invalid_in_xml(character: char) -> bool {
    matches!(character, '\u{fffe}' | '\u{ffff}')
}

/// Make a name from the network safe to show on one short line.
fn clean_name(name: &str) -> String {
    let single_line: String = name
        .chars()
        .filter(|character| !is_direction_mark(*character) && !is_invalid_in_xml(*character))
        .map(|character| match character {
            // Unicode line and paragraph separators are not control characters.
            '\u{2028}' | '\u{2029}' => ' ',
            character if character.is_control() => ' ',
            character => character,
        })
        .collect();
    single_line.trim().to_owned()
}

fn shorten(name: &str) -> String {
    name.chars().take(MAX_NAME_CHARS).collect()
}

fn without_local_suffix(hostname: &str) -> &str {
    let name = hostname.strip_suffix('.').unwrap_or(hostname);
    match name.char_indices().rev().nth(5) {
        Some((start, _)) if name[start..].eq_ignore_ascii_case(".local") => &name[..start],
        _ => hostname,
    }
}

/// The name the sender chose for itself. It is a label, not a verified identity.
fn sender_label(sender: Option<&DeviceIdentity>) -> Option<String> {
    let sender = sender?;
    let display_name = shorten(&clean_name(&sender.display_name));
    let hostname = shorten(without_local_suffix(&clean_name(&sender.hostname)));
    match (display_name.is_empty(), hostname.is_empty()) {
        (false, false) => Some(format!("{display_name}@{hostname}")),
        (false, true) => Some(display_name),
        (true, false) => Some(hostname),
        (true, true) => None,
    }
}

pub fn message(
    kind: NotificationKind,
    language: Option<&str>,
    item_count: u32,
    sender: Option<&DeviceIdentity>,
) -> Message {
    let texts = native_text(language);
    let title = match kind {
        NotificationKind::Incoming => texts.incoming,
        NotificationKind::Received => texts.received,
    };
    let body = if item_count == 1 {
        texts.items_one
    } else {
        texts.items_other
    };
    let sender = sender_label(sender).unwrap_or_else(|| texts.another_device.to_owned());
    Message {
        title: title.to_owned(),
        // The sender goes last, so that its name is never read as a template.
        body: body
            .replace("{n}", &item_count.to_string())
            .replace("{sender}", &sender),
    }
}

/// Linux desktops may read the body as markup.
fn escape_markup(body: &str) -> String {
    body.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// The notification of a request that waits for an answer. Dropping it takes
/// the notification away, however the request ended.
pub struct RequestNotification<R: Runtime> {
    app: AppHandle<R>,
    transfer_id: String,
    shown: Option<tauri::async_runtime::JoinHandle<()>>,
    /// Never sent. On Linux, the notification waits for this to be dropped.
    _ended: oneshot::Sender<()>,
}

impl<R: Runtime> Drop for RequestNotification<R> {
    fn drop(&mut self) {
        let app = self.app.clone();
        let transfer_id = std::mem::take(&mut self.transfer_id);
        let shown = self.shown.take();
        tauri::async_runtime::spawn(async move {
            // It may still be on its way to the system.
            if let Some(shown) = shown {
                let _ = shown.await;
            }
            android_background::send(&app, Call::WithdrawRequest { transfer_id });
        });
    }
}

#[must_use = "the notification goes away when this is dropped"]
pub fn notify_incoming<R: Runtime>(
    app: &AppHandle<R>,
    transfer_id: &str,
    item_count: u32,
    sender: Option<DeviceIdentity>,
) -> RequestNotification<R> {
    let (request, ended) = oneshot::channel();
    let shown = notify(
        app,
        NotificationKind::Incoming,
        transfer_id,
        item_count,
        sender,
        Some(ended),
    );
    RequestNotification {
        app: app.clone(),
        transfer_id: transfer_id.to_owned(),
        shown: Some(shown),
        _ended: request,
    }
}

pub fn notify_received<R: Runtime>(
    app: &AppHandle<R>,
    transfer_id: &str,
    item_count: u32,
    sender: Option<DeviceIdentity>,
) {
    notify(
        app,
        NotificationKind::Received,
        transfer_id,
        item_count,
        sender,
        None,
    );
}

/// Notify on a separate thread, so that a slow or failing notification never
/// affects the transfer.
fn notify<R: Runtime>(
    app: &AppHandle<R>,
    kind: NotificationKind,
    transfer_id: &str,
    item_count: u32,
    sender: Option<DeviceIdentity>,
    ended: Option<oneshot::Receiver<()>>,
) -> tauri::async_runtime::JoinHandle<()> {
    let app = app.clone();
    let transfer_id = transfer_id.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let settings = app.state::<AppState>().get_settings();
        if !should_notify(settings.notifications, is_focused(&app)) {
            return;
        }
        let language = settings.language.as_deref();
        let message = message(kind, language, item_count, sender.as_ref());
        if uses_android_background(&app) {
            let call = android_call(kind, language, transfer_id, message);
            android_background::send(&app, call);
        } else if let Err(error) = show(&app, message, language, ended) {
            tracing::warn!(%error, ?kind, "Could not show the notification");
        }
    })
}

fn uses_android_background<R: Runtime>(app: &AppHandle<R>) -> bool {
    #[cfg(test)]
    if app
        .try_state::<android_background::test_support::Recorder>()
        .is_some()
    {
        return true;
    }
    let _ = app;
    cfg!(target_os = "android")
}

fn android_call(
    kind: NotificationKind,
    language: Option<&str>,
    transfer_id: String,
    Message { title, body }: Message,
) -> Call {
    let texts = native_text(language);
    match kind {
        NotificationKind::Incoming => Call::ShowRequest {
            transfer_id,
            title,
            body,
            accept: texts.accept,
            reject: texts.reject,
        },
        NotificationKind::Received => Call::ShowReceived {
            transfer_id,
            title,
            body,
        },
    }
}

/// Whether to talk to the notification server of a Linux desktop.
fn uses_notification_server<R: Runtime>(app: &AppHandle<R>) -> bool {
    #[cfg(all(test, feature = "desktop", unix))]
    if app
        .try_state::<crate::platform::desktop_notification::test_support::Bus>()
        .is_some()
    {
        return true;
    }
    let _ = app;
    cfg!(target_os = "linux")
}

fn show<R: Runtime>(
    app: &AppHandle<R>,
    mut message: Message,
    language: Option<&str>,
    ended: Option<oneshot::Receiver<()>>,
) -> Result<(), String> {
    let uses_server = uses_notification_server(app);
    if uses_server {
        message.body = escape_markup(&message.body);
    }
    #[cfg(test)]
    if let Some(sink) = app.try_state::<test_support::Sink>() {
        return (sink.0)(message);
    }
    #[cfg(all(
        feature = "desktop",
        any(target_os = "linux", all(test, target_os = "macos"))
    ))]
    if uses_server {
        let open_label = native_text(language).open;
        crate::platform::desktop_notification::show(app, message, open_label, ended);
        return Ok(());
    }
    // Only the notification server uses them all.
    let _ = (language, &ended);
    #[cfg(all(feature = "desktop", target_os = "windows"))]
    {
        crate::platform::desktop_notification::show(app, message, ended.is_some())
    }
    #[cfg(not(all(feature = "desktop", target_os = "windows")))]
    notification(app)?
        .builder()
        .title(message.title)
        .body(message.body)
        .show()
        .map_err(|error| error.to_string())
}

fn notification<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<tauri::State<'_, Notification<R>>, String> {
    app.try_state::<Notification<R>>()
        .ok_or_else(|| "notifications are not available".to_owned())
}

fn is_focused<R: Runtime>(app: &AppHandle<R>) -> bool {
    if cfg!(target_os = "android") {
        return FOCUSED.load(Ordering::SeqCst);
    }
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return false;
    };
    if cfg!(target_os = "windows") {
        return reported_focus_counts(
            FOCUSED.load(Ordering::SeqCst),
            window.is_visible().unwrap_or(false),
            window.is_minimized().unwrap_or(true),
        );
    }
    window.is_focused().unwrap_or(false)
}

/// The last report may be older than the window being hidden or minimized.
fn reported_focus_counts(reported: bool, visible: bool, minimized: bool) -> bool {
    reported && visible && !minimized
}

fn focus_change(event: &RunEvent) -> Option<bool> {
    match event {
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Focused(focused),
            ..
        } if label == MAIN_WINDOW => Some(*focused),
        #[cfg(target_os = "android")]
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Suspended,
            ..
        } if label == MAIN_WINDOW => Some(false),
        _ => None,
    }
}

pub fn handle_run_event(event: &RunEvent) {
    if let Some(focused) = focus_change(event) {
        FOCUSED.store(focused, Ordering::SeqCst);
    }
}

fn permission_name(state: PermissionState) -> &'static str {
    match state {
        PermissionState::Granted => "granted",
        PermissionState::Denied => "denied",
        PermissionState::Prompt | PermissionState::PromptWithRationale => "prompt",
    }
}

/// Blocks on mobile until the system answers. Never call it on the main thread.
pub fn permission<R: Runtime>(app: &AppHandle<R>) -> Result<String, String> {
    notification(app)?
        .permission_state()
        .map(|state| permission_name(state).to_owned())
        .map_err(|error| error.to_string())
}

/// Blocks on mobile until the user answers. Never call it on the main thread.
pub fn request_permission<R: Runtime>(app: &AppHandle<R>) -> Result<String, String> {
    request_unless_granted(permission(app)?, || {
        notification(app)?
            .request_permission()
            .map(|state| permission_name(state).to_owned())
            .map_err(|error| error.to_string())
    })
}

/// Android never answers a request for a permission it already granted.
fn request_unless_granted(
    current: String,
    request: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    if current == "granted" {
        return Ok(current);
    }
    request()
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::Message;

    type Deliver = dyn Fn(Message) -> Result<(), String> + Send + Sync;

    /// Managed by a test app to receive messages instead of the system.
    pub(crate) struct Sink(pub(crate) Box<Deliver>);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(display_name: &str, hostname: &str) -> DeviceIdentity {
        DeviceIdentity {
            device_id: "id".into(),
            display_name: display_name.into(),
            hostname: hostname.into(),
            platform: "linux".into(),
        }
    }

    fn body(item_count: u32, sender: Option<&DeviceIdentity>) -> String {
        message(NotificationKind::Incoming, Some("en"), item_count, sender).body
    }

    #[test]
    fn notifies_only_when_enabled_and_not_focused() {
        assert!(should_notify(true, false));
        assert!(!should_notify(true, true));
        assert!(!should_notify(false, false));
        assert!(!should_notify(false, true));
    }

    #[test]
    fn title_follows_the_kind_and_the_language() {
        let title = |kind, language| message(kind, language, 1, None).title;
        use NotificationKind::{Incoming, Received};
        assert_eq!(title(Incoming, None), "Incoming transfer");
        assert_eq!(title(Received, None), "Transfer received");
        assert_eq!(title(Incoming, Some("pt")), "Nova transferência");
        assert_eq!(title(Received, Some("pt")), "Transferência recebida");
        assert_eq!(title(Incoming, Some("es")), "Transferencia entrante");
        assert_eq!(title(Received, Some("es")), "Transferencia recibida");
    }

    #[test]
    fn body_uses_the_singular_only_for_one_item() {
        let sender = device("Ana", "lab");
        assert_eq!(body(0, Some(&sender)), "0 items from Ana@lab");
        assert_eq!(body(1, Some(&sender)), "1 item from Ana@lab");
        assert_eq!(body(2, Some(&sender)), "2 items from Ana@lab");
        assert_eq!(
            message(NotificationKind::Received, Some("pt"), 3, Some(&sender)).body,
            "3 itens de Ana@lab"
        );
    }

    #[test]
    fn missing_sender_names_are_left_out() {
        assert_eq!(body(1, None), "1 item from another device");
        assert_eq!(
            message(NotificationKind::Incoming, Some("pt"), 1, None).body,
            "1 item de outro dispositivo"
        );
        assert_eq!(body(1, Some(&device("Ana", ""))), "1 item from Ana");
        assert_eq!(body(1, Some(&device("Ana", " \n"))), "1 item from Ana");
        assert_eq!(body(1, Some(&device("", "lab"))), "1 item from lab");
        assert_eq!(
            body(1, Some(&device("\t", ""))),
            "1 item from another device"
        );
    }

    #[test]
    fn local_suffix_is_removed_from_the_hostname() {
        for hostname in ["lab.local", "lab.local.", "lab.LOCAL", "lab.local\n"] {
            assert_eq!(
                body(1, Some(&device("Ana", hostname))),
                "1 item from Ana@lab"
            );
        }
        for hostname in ["lab.localhost", "local", "é.locál"] {
            assert_eq!(
                body(1, Some(&device("Ana", hostname))),
                format!("1 item from Ana@{hostname}")
            );
        }
    }

    #[test]
    fn control_characters_in_names_become_spaces() {
        let sender = device("An\r\na\0B\u{7f}\u{85}C\u{2028}D\u{2029}E\u{1b}", "la\nb");
        assert_eq!(body(1, Some(&sender)), "1 item from An  a B  C D E@la b");
    }

    #[test]
    fn direction_marks_are_removed_from_names() {
        let marks = [
            '\u{061c}', '\u{200e}', '\u{200f}', '\u{202a}', '\u{202b}', '\u{202c}', '\u{202d}',
            '\u{202e}', '\u{2066}', '\u{2067}', '\u{2068}', '\u{2069}',
        ];
        for mark in marks {
            let sender = device(
                &format!("{mark}A{mark}na"),
                &format!("lab.lo{mark}cal{mark}"),
            );
            assert_eq!(
                body(1, Some(&sender)),
                "1 item from Ana@lab",
                "U+{:04X}",
                u32::from(mark)
            );
        }
        let only_marks: String = marks.iter().collect();
        assert_eq!(
            body(1, Some(&device(&only_marks, &only_marks))),
            "1 item from another device"
        );
        // Neighbors of the removed ranges stay.
        let sender = device("a\u{200d}\u{2010}\u{202f}\u{2065}\u{206a}b", "");
        assert_eq!(
            body(1, Some(&sender)),
            "1 item from a\u{200d}\u{2010}\u{202f}\u{2065}\u{206a}b"
        );
    }

    #[test]
    fn names_are_cut_after_direction_marks_are_removed() {
        let sender = device(&"\u{202e}a".repeat(100), "");
        assert_eq!(
            body(1, Some(&sender)),
            format!("1 item from {}", "a".repeat(64))
        );
    }

    #[test]
    fn characters_that_windows_rejects_are_removed_from_names() {
        let sender = device("\u{fffe}A\u{ffff}na", "la\u{ffff}b\u{fffd}");
        assert_eq!(body(1, Some(&sender)), "1 item from Ana@lab\u{fffd}");
        let sender = device("\u{fffe}", "\u{ffff}");
        assert_eq!(body(1, Some(&sender)), "1 item from another device");
    }

    #[test]
    fn reported_focus_counts_only_for_a_window_on_screen() {
        assert!(reported_focus_counts(true, true, false));
        assert!(!reported_focus_counts(false, true, false));
        assert!(!reported_focus_counts(true, false, false));
        assert!(!reported_focus_counts(true, true, true));
    }

    #[test]
    fn permission_is_requested_only_when_it_is_not_granted() {
        let granted = request_unless_granted("granted".into(), || panic!("it never answers"));
        assert_eq!(granted, Ok("granted".to_owned()));
        for (current, answer) in [
            ("denied", Ok("granted".to_owned())),
            ("prompt", Ok("denied".to_owned())),
            ("denied", Err("no activity".to_owned())),
        ] {
            assert_eq!(
                request_unless_granted(current.into(), || answer.clone()),
                answer
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn request_is_withdrawn_only_after_it_was_shown() {
        use std::time::Duration;

        use android_background::test_support::Recorder;
        use tauri::test::{mock_builder, mock_context, noop_assets};

        let app = mock_builder()
            .build(mock_context(noop_assets()))
            .expect("failed to build the mock app");
        app.manage(Recorder::default());
        let show = Call::ShowReceived {
            transfer_id: "one".into(),
            title: "slow".into(),
            body: String::new(),
        };
        let (handle, slow) = (app.handle().clone(), show.clone());
        let shown = tauri::async_runtime::spawn_blocking(move || {
            std::thread::sleep(Duration::from_millis(300));
            android_background::send(&handle, slow);
        });
        drop(RequestNotification {
            app: app.handle().clone(),
            transfer_id: "one".into(),
            shown: Some(shown),
            _ended: oneshot::channel().0,
        });

        tokio::time::sleep(Duration::from_secs(1)).await;
        let calls = app.state::<Recorder>().0.lock().unwrap().clone();
        let withdraw = Call::WithdrawRequest {
            transfer_id: "one".into(),
        };
        assert_eq!(calls, [show, withdraw]);
    }

    #[test]
    fn markup_is_escaped_once() {
        assert_eq!(
            escape_markup("1 item from <b>A & B</b>@lab"),
            "1 item from &lt;b&gt;A &amp; B&lt;/b&gt;@lab"
        );
        assert_eq!(escape_markup("&lt;b&gt;"), "&amp;lt;b&amp;gt;");
        assert_eq!(escape_markup("Ana@lab"), "Ana@lab");
    }

    #[test]
    fn long_names_are_cut_to_64_characters_each() {
        let sender = device(&"é".repeat(5000), &format!("{}.local", "h".repeat(5000)));
        assert_eq!(
            body(1, Some(&sender)),
            format!("1 item from {}@{}", "é".repeat(64), "h".repeat(64))
        );
        let exact = device(&"a".repeat(64), &format!("{}.local", "h".repeat(64)));
        assert_eq!(
            body(1, Some(&exact)),
            format!("1 item from {}@{}", "a".repeat(64), "h".repeat(64))
        );
    }

    #[test]
    fn names_are_never_read_as_templates() {
        let sender = device("{n} {sender}", "{sender}");
        assert_eq!(body(7, Some(&sender)), "7 items from {n} {sender}@{sender}");
    }

    #[test]
    fn permission_states_have_three_names() {
        assert_eq!(permission_name(PermissionState::Granted), "granted");
        assert_eq!(permission_name(PermissionState::Denied), "denied");
        assert_eq!(permission_name(PermissionState::Prompt), "prompt");
        assert_eq!(
            permission_name(PermissionState::PromptWithRationale),
            "prompt"
        );
    }
}
