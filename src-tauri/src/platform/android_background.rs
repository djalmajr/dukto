//! Keeps Android receiving while the app is not on screen.
//!
//! The Kotlin side owns the service, the notifications, and the wake locks.
//! Calls go through one queue, so that a request is never withdrawn before it
//! is shown, nor a wake lock released before it is held. Other systems have no
//! queue, and the calls do nothing there.

use std::future::Future;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::{AppHandle, Runtime};

use crate::state::app_state::AppState;
use crate::transfer::server::TransferServer;

const SERVICE_UNAVAILABLE: &str = "background service unavailable";
/// The wake lock lasts 30 minutes, so progress renews it only now and then.
const WAKE_LOCK_RENEWAL: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) enum Call {
    StartService {
        title: &'static str,
        body: &'static str,
    },
    StopService,
    ShowRequest {
        transfer_id: String,
        title: String,
        body: String,
        accept: &'static str,
        reject: &'static str,
    },
    WithdrawRequest {
        transfer_id: String,
    },
    ShowReceived {
        transfer_id: String,
        title: String,
        body: String,
    },
    HoldWakeLock {
        transfer_id: String,
    },
    ReleaseWakeLock {
        transfer_id: String,
    },
    #[cfg(target_os = "android")]
    OpenNotificationSettings,
}

/// Queue a call without waiting for it.
pub(crate) fn send<R: Runtime>(app: &AppHandle<R>, call: Call) {
    #[cfg(test)]
    {
        use tauri::Manager;
        if let Some(recorder) = app.try_state::<test_support::Recorder>() {
            recorder.0.lock().unwrap().push(call.clone());
        }
    }
    #[cfg(target_os = "android")]
    android::queue(app, call, None);
    #[cfg(not(target_os = "android"))]
    let _ = (app, call);
}

/// The answer given on a notification.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestAnswer {
    transfer_id: String,
    accepted: bool,
}

/// Deliver an answer. The server ignores requests that already ended.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub(crate) async fn answer_request(server: &TransferServer, payload: &str) {
    match serde_json::from_str::<RequestAnswer>(payload) {
        Ok(answer) => {
            server.respond(&answer.transfer_id, answer.accepted).await;
        }
        Err(error) => tracing::warn!(%error, "Invalid answer from the notification"),
    }
}

/// Save the option only when the service agrees with it.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
async fn change_run_in_background(
    state: &AppState,
    enabled: bool,
    start: impl Future<Output = Result<(), String>>,
    stop: impl Future<Output = Result<(), String>>,
) -> Result<(), String> {
    let started = if enabled { start.await } else { Ok(()) };
    if let Err(error) = &started {
        tracing::warn!(%error, "Could not start the background service");
    }
    let active = enabled && started.is_ok();
    let saved = state.set_run_in_background(active);
    if !active || saved.is_err() {
        if let Err(error) = stop.await {
            tracing::warn!(%error, "Could not stop the background service");
        }
    }
    saved?;
    started.map_err(|_| SERVICE_UNAVAILABLE.to_owned())
}

/// Keeps the processor awake during one accepted transfer, until it is dropped.
pub(crate) struct TransferWakeLock<R: Runtime> {
    app: AppHandle<R>,
    transfer_id: String,
    renewed: Mutex<Instant>,
}

impl<R: Runtime> TransferWakeLock<R> {
    pub(crate) fn hold(app: &AppHandle<R>, transfer_id: &str) -> Self {
        let lock = Self {
            app: app.clone(),
            transfer_id: transfer_id.to_owned(),
            renewed: Mutex::new(Instant::now()),
        };
        lock.send_hold();
        lock
    }

    /// Call on every progress. It reaches the system at most once a minute.
    pub(crate) fn renew(&self) {
        self.renew_at(Instant::now());
    }

    fn renew_at(&self, now: Instant) {
        let mut renewed = self.renewed.lock().unwrap();
        if now.duration_since(*renewed) >= WAKE_LOCK_RENEWAL {
            *renewed = now;
            self.send_hold();
        }
    }

    fn send_hold(&self) {
        send(
            &self.app,
            Call::HoldWakeLock {
                transfer_id: self.transfer_id.clone(),
            },
        );
    }
}

impl<R: Runtime> Drop for TransferWakeLock<R> {
    fn drop(&mut self) {
        send(
            &self.app,
            Call::ReleaseWakeLock {
                transfer_id: std::mem::take(&mut self.transfer_id),
            },
        );
    }
}

#[cfg(target_os = "android")]
pub use android::{
    handle_run_event, init, open_notification_settings, set_language, set_run_in_background,
};

#[cfg(target_os = "android")]
mod android {
    use std::sync::Arc;

    use serde_json::{json, Value};
    use tauri::ipc::{Channel, InvokeResponseBody};
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{Manager, RunEvent, WindowEvent};
    use tokio::sync::{mpsc, oneshot};

    use super::*;
    use crate::native_text::{native_text, NativeText};

    const PLUGIN_IDENTIFIER: &str = "app.dukto";
    /// A call to an activity that is going away is never answered.
    const CALL_TIMEOUT: Duration = Duration::from_secs(10);

    type Reply = oneshot::Sender<Result<(), String>>;

    struct Job {
        command: &'static str,
        payload: Value,
        reply: Option<Reply>,
    }

    struct Queue(mpsc::UnboundedSender<Job>);

    fn job(call: Call, texts: &NativeText, reply: Option<Reply>) -> Job {
        let (command, payload) = match call {
            Call::StartService { title, body } => (
                "startService",
                json!({ "channelName": texts.ready_title, "title": title, "body": body }),
            ),
            Call::StopService => ("stopService", json!({})),
            Call::ShowRequest {
                transfer_id,
                title,
                body,
                accept,
                reject,
            } => (
                "showRequest",
                json!({
                    "channelName": texts.incoming,
                    "transferId": transfer_id,
                    "title": title,
                    "body": body,
                    "accept": accept,
                    "reject": reject,
                }),
            ),
            Call::WithdrawRequest { transfer_id } => {
                ("withdrawRequest", json!({ "transferId": transfer_id }))
            }
            Call::ShowReceived {
                transfer_id,
                title,
                body,
            } => (
                "showReceived",
                json!({
                    "channelName": texts.incoming,
                    "transferId": transfer_id,
                    "title": title,
                    "body": body,
                }),
            ),
            Call::HoldWakeLock { transfer_id } => {
                ("holdWakeLock", json!({ "transferId": transfer_id }))
            }
            Call::ReleaseWakeLock { transfer_id } => {
                ("releaseWakeLock", json!({ "transferId": transfer_id }))
            }
            Call::OpenNotificationSettings => ("openNotificationSettings", json!({})),
        };
        Job {
            command,
            payload,
            reply,
        }
    }

    fn texts<R: Runtime>(app: &AppHandle<R>) -> &'static NativeText {
        let settings = app.state::<AppState>().get_settings();
        native_text(settings.language.as_deref())
    }

    pub(super) fn queue<R: Runtime>(app: &AppHandle<R>, call: Call, reply: Option<Reply>) {
        let job = job(call, texts(app), reply);
        if app.state::<Queue>().0.send(job).is_err() {
            tracing::warn!("The Android queue is closed");
        }
    }

    async fn run<R: Runtime>(handle: PluginHandle<R>, job: Job) {
        let Job {
            command,
            payload,
            reply,
        } = job;
        // Tauri panics when there is no activity, and its answer needs a
        // receiver that is still alive. A separate task covers both.
        let call = tauri::async_runtime::spawn(async move {
            handle
                .run_mobile_plugin_async::<()>(command, payload)
                .await
                .map_err(|error| error.to_string())
        });
        let result = match tokio::time::timeout(CALL_TIMEOUT, call).await {
            Ok(Ok(result)) => result,
            Ok(Err(error)) => Err(error.to_string()),
            Err(_) => Err("no answer from Android".to_owned()),
        };
        match reply {
            Some(reply) => {
                let _ = reply.send(result);
            }
            None => {
                if let Err(error) = result {
                    tracing::warn!(%error, command, "The Android call failed");
                }
            }
        }
    }

    async fn request<R: Runtime>(app: &AppHandle<R>, call: Call) -> Result<(), String> {
        let (reply, result) = oneshot::channel();
        queue(app, call, Some(reply));
        result
            .await
            .unwrap_or_else(|_| Err("the Android queue is closed".to_owned()))
    }

    async fn start_service<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
        let texts = texts(app);
        let call = Call::StartService {
            title: texts.ready_title,
            body: texts.ready_body,
        };
        request(app, call).await
    }

    pub async fn set_run_in_background<R: Runtime>(
        app: &AppHandle<R>,
        enabled: bool,
    ) -> Result<(), String> {
        change_run_in_background(
            &app.state::<AppState>(),
            enabled,
            start_service(app),
            request(app, Call::StopService),
        )
        .await
    }

    pub async fn open_notification_settings<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
        request(app, Call::OpenNotificationSettings).await
    }

    /// Save the language and update the fixed notification.
    pub async fn set_language<R: Runtime>(
        app: &AppHandle<R>,
        language: String,
    ) -> Result<(), String> {
        app.state::<AppState>().set_language(language)?;
        refresh_service(app).await;
        Ok(())
    }

    /// Start the service, or update its texts, when the option is on.
    async fn refresh_service<R: Runtime>(app: &AppHandle<R>) {
        if !app.state::<AppState>().get_settings().run_in_background {
            return;
        }
        if let Err(error) = start_service(app).await {
            tracing::warn!(%error, "Could not start the background service");
        }
    }

    /// The service can only start while the app is visible, so every time the
    /// app comes to the front is a chance to start it.
    pub fn handle_run_event<R: Runtime>(app: &AppHandle<R>, event: &RunEvent) {
        if let RunEvent::WindowEvent {
            event: WindowEvent::Focused(true),
            ..
        } = event
        {
            let app = app.clone();
            tauri::async_runtime::spawn(async move { refresh_service(&app).await });
        }
    }

    pub fn init<R: Runtime>() -> TauriPlugin<R> {
        Builder::new("background")
            .setup(|app: &AppHandle<R>, api| {
                let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "BackgroundPlugin")?;
                let (sender, mut jobs) = mpsc::unbounded_channel::<Job>();

                let answers = app.clone();
                let handler: Channel = Channel::new(move |body| {
                    if let InvokeResponseBody::Json(payload) = body {
                        let app = answers.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Some(server) = app.try_state::<Arc<TransferServer>>() {
                                answer_request(&server, &payload).await;
                            }
                        });
                    }
                    Ok(())
                });
                let _ = sender.send(Job {
                    command: "setResponseHandler",
                    payload: json!({ "handler": handler }),
                    reply: None,
                });

                tauri::async_runtime::spawn(async move {
                    while let Some(job) = jobs.recv().await {
                        run(handle.clone(), job).await;
                    }
                });
                app.manage(Queue(sender));
                Ok(())
            })
            .build()
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::{Call, Mutex};

    /// Managed by a test app to see what Android would be asked to do.
    #[derive(Default)]
    pub(crate) struct Recorder(pub(crate) Mutex<Vec<Call>>);
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::Manager;

    use super::*;
    use crate::state::device::DeviceIdentity;
    use crate::state::settings::Settings;

    struct TestState(AppState);

    impl TestState {
        fn new(run_in_background: bool) -> Self {
            let dir = std::env::temp_dir().join(format!("dukto-android-{}", uuid::Uuid::new_v4()));
            Settings {
                run_in_background,
                ..Settings::default()
            }
            .save(&dir)
            .unwrap();
            let device = DeviceIdentity {
                device_id: "id".into(),
                display_name: "Phone".into(),
                hostname: "phone".into(),
                platform: "android".into(),
            };
            Self(AppState::new(device, dir))
        }

        /// The option in memory and on disk.
        fn saved(&self) -> (bool, bool) {
            (
                self.0.get_settings().run_in_background,
                Settings::load(&self.0.data_dir).run_in_background,
            )
        }
    }

    impl Drop for TestState {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0.data_dir).ok();
        }
    }

    #[tokio::test]
    async fn option_is_saved_only_after_the_service_starts() {
        let state = TestState::new(false);
        let start = async {
            assert_eq!(state.saved(), (false, false));
            Ok(())
        };
        let stop = async { panic!("the service must keep running") };
        let result = change_run_in_background(&state.0, true, start, stop).await;
        assert_eq!(result, Ok(()));
        assert_eq!(state.saved(), (true, true));
    }

    #[tokio::test]
    async fn option_stays_off_when_the_service_cannot_start() {
        for before in [false, true] {
            let state = TestState::new(before);
            let start = async { Err("not allowed".to_owned()) };
            let result = change_run_in_background(&state.0, true, start, async { Ok(()) }).await;
            assert_eq!(result, Err("background service unavailable".to_owned()));
            assert_eq!(state.saved(), (false, false));
        }
    }

    #[tokio::test]
    async fn turning_off_stops_the_service_even_if_it_complains() {
        for outcome in [Ok(()), Err("gone".to_owned())] {
            let state = TestState::new(true);
            let stopped = Cell::new(false);
            let start = async { panic!("the service must not start") };
            let stop = async {
                stopped.set(true);
                outcome
            };
            let result = change_run_in_background(&state.0, false, start, stop).await;
            assert_eq!(result, Ok(()));
            assert!(stopped.get());
            assert_eq!(state.saved(), (false, false));
        }
    }

    #[test]
    fn wake_lock_is_renewed_at_most_once_a_minute_and_released_once() {
        let app = mock_builder()
            .build(mock_context(noop_assets()))
            .expect("failed to build the mock app");
        app.manage(test_support::Recorder::default());
        let hold = Call::HoldWakeLock {
            transfer_id: "one".into(),
        };
        let release = Call::ReleaseWakeLock {
            transfer_id: "one".into(),
        };

        let lock = TransferWakeLock::hold(app.handle(), "one");
        let start = *lock.renewed.lock().unwrap();
        lock.renew_at(start + Duration::from_secs(59));
        lock.renew_at(start + Duration::from_secs(60));
        lock.renew_at(start + Duration::from_secs(119));
        lock.renew_at(start + Duration::from_secs(120));
        drop(lock);

        let calls = app
            .state::<test_support::Recorder>()
            .0
            .lock()
            .unwrap()
            .clone();
        assert_eq!(calls, [hold.clone(), hold.clone(), hold, release]);
    }
}
