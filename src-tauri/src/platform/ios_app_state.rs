use std::sync::mpsc;
use std::time::Duration;

use objc2::MainThreadMarker;
use objc2_ui_kit::{UIApplication, UIApplicationState};
use tauri::AppHandle;

/// The main thread can be waiting for the thread that asks, so the question has a limit.
const ANSWER_WAIT: Duration = Duration::from_millis(200);

/// Whether the person is using Dukto now. While the system asks something over it, the app is not
/// active. Without an answer in time, this says that it is not.
pub fn is_active(app: &AppHandle) -> bool {
    let (answer, active) = mpsc::channel();
    let asked = app.run_on_main_thread(move || {
        let main_thread = MainThreadMarker::new().expect("iOS UI callback must run on main thread");
        let state = UIApplication::sharedApplication(main_thread).applicationState();
        let _ = answer.send(state == UIApplicationState::Active);
    });
    asked.is_ok() && active.recv_timeout(ANSWER_WAIT).unwrap_or(false)
}
