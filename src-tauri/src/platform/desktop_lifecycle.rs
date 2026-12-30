//! Keeps the desktop app receiving after its window is closed.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{AppHandle, Manager, RunEvent, Runtime, WindowEvent};

use crate::native_text::{native_text, NativeText};
use crate::state::app_state::AppState;

const MAIN_WINDOW: &str = "main";
const TRAY_ID: &str = "main";
const TRAY_NAME: &str = "Dukto";
const OPEN_ITEM: &str = "open";
const QUIT_ITEM: &str = "quit";
const TRAY_UNAVAILABLE: &str = "tray unavailable";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseAction {
    Hide,
    Quit,
}

pub fn close_action(run_in_background: bool) -> CloseAction {
    if run_in_background {
        CloseAction::Hide
    } else {
        CloseAction::Quit
    }
}

/// The part of the tray icon that follows the settings.
trait Tray: Clone {
    fn set_visible(&self, visible: bool) -> tauri::Result<()>;
    fn set_texts(&self, texts: &NativeText) -> tauri::Result<()>;
}

struct DesktopTray<R: Runtime> {
    icon: TrayIcon<R>,
    open: MenuItem<R>,
    quit: MenuItem<R>,
}

impl<R: Runtime> Clone for DesktopTray<R> {
    fn clone(&self) -> Self {
        Self {
            icon: self.icon.clone(),
            open: self.open.clone(),
            quit: self.quit.clone(),
        }
    }
}

impl<R: Runtime> Tray for DesktopTray<R> {
    fn set_visible(&self, visible: bool) -> tauri::Result<()> {
        self.icon.set_visible(visible)
    }

    fn set_texts(&self, texts: &NativeText) -> tauri::Result<()> {
        self.open.set_text(texts.open)?;
        self.quit.set_text(texts.quit)
    }
}

impl<R: Runtime> DesktopTray<R> {
    /// Create a visible tray icon.
    fn create(app: &AppHandle<R>, texts: &NativeText) -> tauri::Result<Self> {
        let open = MenuItem::with_id(app, OPEN_ITEM, texts.open, true, None::<&str>)?;
        let quit = MenuItem::with_id(app, QUIT_ITEM, texts.quit, true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&open, &quit])?;

        let builder = TrayIconBuilder::with_id(TRAY_ID)
            // The only name that Windows shows and tells screen readers.
            .tooltip(TRAY_NAME)
            .menu(&menu)
            .show_menu_on_left_click(!cfg!(target_os = "windows"))
            .on_menu_event(|app, event| match event.id().as_ref() {
                OPEN_ITEM => show_main_window(app),
                QUIT_ITEM => app.exit(0),
                _ => {}
            });

        #[cfg(target_os = "windows")]
        let builder = builder.on_tray_icon_event(|tray, event| {
            use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

        #[cfg(target_os = "macos")]
        let builder = builder
            .icon(tauri::include_image!("icons/tray/macos-template.png"))
            .icon_as_template(true);
        #[cfg(not(target_os = "macos"))]
        let builder = builder.icon(app.default_window_icon().cloned().ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "the app has no default icon")
        })?);

        let icon = builder.build(app)?;
        #[cfg(target_os = "linux")]
        if std::env::var_os("OMARCHY_PATH").is_some() {
            if let Err(error) = follow_bar_color(app, &icon) {
                tracing::warn!(%error, "Could not use the tray icon that follows the theme");
            }
        }
        Ok(Self { icon, open, quit })
    }
}

/// Omarchy paints an icon in the color of its bar when the name ends in
/// `-symbolic`. Other desktops keep the app icon, because one that does not
/// paint it could show white on white.
///
/// Qt also looks up the part before the last hyphen, and before the folder of
/// the app. That part must not be `dukto`, the name of the installed app icon.
#[cfg(target_os = "linux")]
const SYMBOLIC_ICON: &str = "dukto_tray-symbolic";

/// Tauri always names the icon file itself, so the name is changed afterwards.
#[cfg(target_os = "linux")]
fn follow_bar_color<R: Runtime>(app: &AppHandle<R>, icon: &TrayIcon<R>) -> tauri::Result<()> {
    let folder = app.path().runtime_dir()?.join("tray-icon");
    write_symbolic_icon(&folder)?;
    icon.with_inner_tray_icon(move |icon| {
        // SAFETY: the pointer is valid during this call. The value only wraps
        // the pointer of the indicator, and the copy never frees it.
        let mut indicator =
            std::mem::ManuallyDrop::new(unsafe { std::ptr::read(icon.app_indicator()) });
        indicator.set_icon_theme_path(&folder.to_string_lossy());
        indicator.set_icon_full(SYMBOLIC_ICON, "Dukto");
    })
}

#[cfg(target_os = "linux")]
fn write_symbolic_icon(folder: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(folder)?;
    std::fs::write(
        folder.join(SYMBOLIC_ICON).with_extension("svg"),
        include_bytes!("../../icons/tray/dukto_tray-symbolic.svg"),
    )
}

/// Stops App Nap from slowing the network down. The Mac can still sleep.
#[cfg(target_os = "macos")]
#[derive(Default)]
struct BackgroundActivity(Mutex<Option<ActivityToken>>);

#[cfg(target_os = "macos")]
struct ActivityToken(
    objc2::rc::Retained<objc2::runtime::ProtocolObject<dyn objc2::runtime::NSObjectProtocol>>,
);

// SAFETY: the token is opaque. It is only handed back to NSProcessInfo, which
// is thread-safe and accepts it from any thread.
#[cfg(target_os = "macos")]
unsafe impl Send for ActivityToken {}

#[cfg(target_os = "macos")]
impl BackgroundActivity {
    const OPTIONS: objc2_foundation::NSActivityOptions =
        objc2_foundation::NSActivityOptions::UserInitiatedAllowingIdleSystemSleep;

    fn set_active(&self, active: bool) {
        use objc2_foundation::{NSProcessInfo, NSString};

        let mut token = self.0.lock().unwrap();
        if active {
            token.get_or_insert_with(|| {
                ActivityToken(
                    NSProcessInfo::processInfo().beginActivityWithOptions_reason(
                        Self::OPTIONS,
                        &NSString::from_str("Receiving files in the background"),
                    ),
                )
            });
        } else if let Some(token) = token.take() {
            // SAFETY: the token came from beginActivityWithOptions and `take`
            // makes sure it is ended only once.
            unsafe { NSProcessInfo::processInfo().endActivity(&token.0) };
        }
    }
}

/// Whether the desktop shows tray icons at all. Only Linux desktops may not,
/// and creating the icon succeeds there anyway. `None` means that the desktop
/// took too long to answer.
#[cfg(not(target_os = "linux"))]
fn desktop_shows_tray_icons() -> Option<bool> {
    Some(true)
}

#[cfg(target_os = "linux")]
fn desktop_shows_tray_icons() -> Option<bool> {
    use gio::prelude::ToVariant;

    const WATCHER: &str = "org.kde.StatusNotifierWatcher";
    let host_registered = || -> Result<Option<bool>, gio::glib::Error> {
        let reply = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE)?.call_sync(
            Some(WATCHER),
            "/StatusNotifierWatcher",
            "org.freedesktop.DBus.Properties",
            "Get",
            Some(&(WATCHER, "IsStatusNotifierHostRegistered").to_variant()),
            None,
            gio::DBusCallFlags::NO_AUTO_START,
            500,
            gio::Cancellable::NONE,
        )?;
        Ok(reply
            .try_child_value(0)
            .and_then(|value| value.as_variant())
            .and_then(|value| value.get::<bool>()))
    };
    match host_registered() {
        Ok(registered) => Some(registered.unwrap_or(false)),
        // Without the service, the bus refuses the call at once. So a slow
        // answer says that the service is there.
        Err(error) if error.matches(gio::IOErrorEnum::TimedOut) => {
            tracing::info!(%error, "The desktop did not say in time whether it shows tray icons");
            None
        }
        Err(error) => {
            tracing::info!(%error, "This desktop does not show tray icons");
            Some(false)
        }
    }
}

struct DesktopLifecycle<T> {
    tray: Mutex<Option<T>>,
    /// Asked again on every use, because a panel can start or stop at any time.
    shows_tray_icons: fn() -> Option<bool>,
    /// The last answer to that question. It counts while the desktop is slow.
    showed_tray_icons: AtomicBool,
    /// True only while the tray icon is on screen, so that a hidden window can
    /// always be brought back.
    hides_on_close: AtomicBool,
    #[cfg(target_os = "macos")]
    activity: BackgroundActivity,
}

impl<T: Tray> DesktopLifecycle<T> {
    fn new(shows_tray_icons: fn() -> Option<bool>) -> Self {
        Self {
            tray: Mutex::new(None),
            shows_tray_icons,
            showed_tray_icons: AtomicBool::new(true),
            hides_on_close: AtomicBool::new(false),
            #[cfg(target_os = "macos")]
            activity: BackgroundActivity::default(),
        }
    }

    fn shows_tray_icons(&self) -> bool {
        match (self.shows_tray_icons)() {
            Some(answer) => {
                self.showed_tray_icons.store(answer, Ordering::SeqCst);
                answer
            }
            None => self.showed_tray_icons.load(Ordering::SeqCst),
        }
    }

    fn close_action(&self) -> CloseAction {
        close_action(self.hides_on_close.load(Ordering::SeqCst) && self.shows_tray_icons())
    }

    /// `on`, `off`, or `trayUnavailable` when the option is saved but closing
    /// the window would quit anyway.
    fn background_status(&self, state: &AppState) -> &'static str {
        if !state.get_settings().run_in_background {
            return "off";
        }
        match self.close_action() {
            CloseAction::Hide => "on",
            CloseAction::Quit => "trayUnavailable",
        }
    }

    /// Fails only when the option is on and the icon cannot be shown. In that
    /// case nothing stays active, and closing the window quits.
    fn apply(
        &self,
        run_in_background: bool,
        texts: &NativeText,
        create: impl FnOnce() -> tauri::Result<T>,
    ) -> Result<(), String> {
        let updated = self.apply_tray(run_in_background, texts, create);
        if let Err(error) = &updated {
            tracing::warn!(%error, "Could not update the tray icon");
        }
        let active = run_in_background && updated.is_ok();
        self.hides_on_close.store(active, Ordering::SeqCst);
        #[cfg(target_os = "macos")]
        self.activity.set_active(active);

        if run_in_background && !active {
            return Err(TRAY_UNAVAILABLE.to_owned());
        }
        Ok(())
    }

    fn apply_saved(
        &self,
        state: &AppState,
        create: impl FnOnce(&NativeText) -> tauri::Result<T>,
    ) -> Result<(), String> {
        // A copy, so that the settings are not locked during tray calls.
        let settings = state.get_settings();
        let texts = native_text(settings.language.as_deref());
        self.apply(settings.run_in_background, texts, || create(texts))
    }

    /// Save and apply the option. It goes back to off when the icon cannot be
    /// shown, because closing the window would quit. At startup the option is
    /// kept instead: the panel may simply not be ready yet.
    fn set_run_in_background(
        &self,
        state: &AppState,
        enabled: bool,
        create: impl FnOnce(&NativeText) -> tauri::Result<T>,
    ) -> Result<(), String> {
        if enabled && !self.shows_tray_icons() {
            state.set_run_in_background(false)?;
            let _ = self.apply_saved(state, create);
            return Err(TRAY_UNAVAILABLE.to_owned());
        }
        state.set_run_in_background(enabled)?;
        let applied = self.apply_saved(state, create);
        if applied.is_err() {
            if let Err(error) = state.set_run_in_background(false) {
                tracing::warn!(%error, "Could not save the background option as off");
            }
        }
        applied
    }

    /// Save the language and update the menu texts. A tray failure is already
    /// logged and does not affect the language.
    fn set_language(
        &self,
        state: &AppState,
        language: String,
        create: impl FnOnce(&NativeText) -> tauri::Result<T>,
    ) -> Result<(), String> {
        state.set_language(language)?;
        let _ = self.apply_saved(state, create);
        Ok(())
    }

    fn apply_tray(
        &self,
        visible: bool,
        texts: &NativeText,
        create: impl FnOnce() -> tauri::Result<T>,
    ) -> tauri::Result<()> {
        // Tray calls may wait for the main thread, so the lock is not held
        // while they run.
        let current = self.tray.lock().unwrap().clone();
        match current {
            Some(tray) => {
                if let Err(error) = tray.set_texts(texts) {
                    tracing::warn!(%error, "Could not update the tray menu texts");
                }
                tray.set_visible(visible)
            }
            None if visible => {
                let tray = create()?;
                *self.tray.lock().unwrap() = Some(tray);
                Ok(())
            }
            None => Ok(()),
        }
    }
}

fn create_tray<R: Runtime>(
    app: &AppHandle<R>,
    texts: &NativeText,
) -> tauri::Result<DesktopTray<R>> {
    // On Linux, a missing appindicator library panics instead of returning an
    // error.
    catch_unwind(AssertUnwindSafe(|| DesktopTray::create(app, texts)))
        .unwrap_or_else(|_| Err(std::io::Error::other("tray icon creation panicked").into()))
}

/// Start following the settings. Needs `AppState` to be managed already. A
/// tray failure is only logged, and the saved option stays as it is.
pub fn init<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    show_window_on_activation(app);
    app.manage(DesktopLifecycle::<DesktopTray<R>>::new(
        desktop_shows_tray_icons,
    ));
    let _ = apply_settings(app);
}

/// Bring the tray icon, its texts, and the App Nap activity in line with the
/// saved settings.
pub fn apply_settings<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    app.state::<DesktopLifecycle<DesktopTray<R>>>()
        .apply_saved(&app.state::<AppState>(), |texts| create_tray(app, texts))
}

pub fn set_run_in_background<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    app.state::<DesktopLifecycle<DesktopTray<R>>>()
        .set_run_in_background(&app.state::<AppState>(), enabled, |texts| {
            create_tray(app, texts)
        })
}

/// Whether closing the window really keeps Dukto running. Linux may take a
/// moment to answer, so never call it on the main thread.
pub fn background_status<R: Runtime>(app: &AppHandle<R>) -> &'static str {
    app.state::<DesktopLifecycle<DesktopTray<R>>>()
        .background_status(&app.state::<AppState>())
}

pub fn set_language<R: Runtime>(app: &AppHandle<R>, language: String) -> Result<(), String> {
    app.state::<DesktopLifecycle<DesktopTray<R>>>()
        .set_language(&app.state::<AppState>(), language, |texts| {
            create_tray(app, texts)
        })
}

/// Clicking a notification only activates the app: macOS sends no reopen event.
/// Closing the window hides the app, so the click always activates it.
#[cfg(target_os = "macos")]
fn show_window_on_activation<R: Runtime>(app: &AppHandle<R>) {
    use objc2_foundation::{NSNotification, NSNotificationCenter, NSString};

    let app = app.clone();
    let block = block2::RcBlock::new(move |_: std::ptr::NonNull<NSNotification>| {
        let hidden = app
            .get_webview_window(MAIN_WINDOW)
            .is_some_and(|window| !window.is_visible().unwrap_or(true));
        if hidden {
            show_main_window(&app);
        }
    });
    // SAFETY: AppKit posts this notification on the main thread, and without a
    // queue the block runs there too. The center keeps the observer until the
    // app exits.
    unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(&NSString::from_str(
                "NSApplicationDidBecomeActiveNotification",
            )),
            None,
            None,
            &block,
        );
    }
}

/// Whether macOS shows Dukto in the Dock. `set_dock_visibility` does not serve
/// here: it also keeps the windows from hiding with Command-H, for good.
#[cfg(target_os = "macos")]
fn show_in_dock<R: Runtime>(app: &AppHandle<R>, visible: bool) {
    #[cfg(test)]
    if let Some(changes) = app.try_state::<test_support::DockChanges>() {
        changes.0.lock().unwrap().push(visible);
    }
    // The screen tests keep the app out of the way of the person for the whole run.
    if cfg!(feature = "e2e") {
        return;
    }
    let policy = if visible {
        tauri::ActivationPolicy::Regular
    } else {
        tauri::ActivationPolicy::Accessory
    };
    if let Err(error) = app.set_activation_policy(policy) {
        tracing::warn!(%error, visible, "Could not change the Dock icon");
    }
}

pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    // Before the window, so that it opens with the menus of Dukto.
    #[cfg(target_os = "macos")]
    show_in_dock(app, true);
    #[cfg(target_os = "macos")]
    if let Err(error) = app.show() {
        tracing::warn!(%error, "Could not unhide the app");
    }
    let result = window
        .show()
        .and_then(|()| window.unminimize())
        .and_then(|()| window.set_focus());
    if let Err(error) = result {
        tracing::warn!(%error, "Could not show the main window");
    }
}

/// Show the window after a click on a notification. `token` proves the click to
/// the Linux desktop, which may otherwise keep the window behind others.
#[cfg(any(target_os = "linux", target_os = "windows", test))]
pub fn show_main_window_from_notification<R: Runtime>(app: &AppHandle<R>, token: Option<String>) {
    #[cfg(test)]
    if let Some(shown) = app.try_state::<test_support::ShownWindows>() {
        shown.0.lock().unwrap().push(token.clone());
    }
    #[cfg(target_os = "linux")]
    if let Some(token) = token {
        use_activation_token(app, token);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = token;
    show_main_window(app);
}

/// The next focus request spends the token. It is queued before that request.
#[cfg(target_os = "linux")]
fn use_activation_token<R: Runtime>(app: &AppHandle<R>, token: String) {
    use gtk::gdk::prelude::DisplayExtManual;
    use gtk::glib::object::ObjectType;
    use gtk::prelude::{GtkWindowExt, WidgetExt};

    let handle = app.clone();
    let queued = app.run_on_main_thread(move || {
        let Some(Ok(window)) = handle
            .get_webview_window(MAIN_WINDOW)
            .map(|window| window.gtk_window())
        else {
            return;
        };
        let display = window.display();
        if !display.backend().is_wayland() {
            window.set_startup_id(&token);
            return;
        }
        let Ok(token) = std::ffi::CString::new(token) else {
            return;
        };
        // SAFETY: this is the main thread, the display is a Wayland one, and
        // GTK copies the token.
        unsafe {
            gdk_wayland_sys::gdk_wayland_display_set_startup_notification_id(
                display.as_ptr().cast(),
                token.as_ptr(),
            );
        }
    });
    if let Err(error) = queued {
        tracing::warn!(%error, "Could not use the activation token");
    }
}

pub fn handle_run_event<R: Runtime>(app: &AppHandle<R>, event: &RunEvent) {
    match event {
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } if label == MAIN_WINDOW => {
            let hides = app
                .try_state::<DesktopLifecycle<DesktopTray<R>>>()
                .is_some_and(|lifecycle| lifecycle.close_action() == CloseAction::Hide);
            if !hides {
                return;
            }
            let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
                return;
            };
            match window.hide() {
                Ok(()) => {
                    api.prevent_close();
                    // macOS shows no notification for the active app, and only
                    // an inactive app gets the activation event of a click.
                    #[cfg(target_os = "macos")]
                    if let Err(error) = app.hide() {
                        tracing::warn!(%error, "Could not return the focus to the previous app");
                    }
                    // After the previous app has the focus again.
                    #[cfg(target_os = "macos")]
                    show_in_dock(app, false);
                }
                Err(error) => tracing::warn!(%error, "Could not hide the main window"),
            }
        }
        // macOS delivers links without a reopen event, so show the invitation too.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } | RunEvent::Opened { .. } => show_main_window(app),
        _ => {}
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    /// Managed by a test app to see the windows shown by clicks, with their
    /// tokens.
    #[derive(Default)]
    pub(crate) struct ShownWindows(pub(crate) std::sync::Mutex<Vec<Option<String>>>);

    /// Managed by a test app to see when Dukto enters and leaves the Dock.
    #[cfg(target_os = "macos")]
    #[derive(Default)]
    pub(crate) struct DockChanges(pub(crate) std::sync::Arc<std::sync::Mutex<Vec<bool>>>);
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::WebviewWindowBuilder;

    use super::*;
    use crate::state::device::DeviceIdentity;
    use crate::state::settings::Settings;

    #[cfg(target_os = "linux")]
    #[test]
    fn symbolic_icon_is_written_with_the_name_that_omarchy_paints() {
        let folder = std::env::temp_dir().join(format!("dukto-tray-{}", uuid::Uuid::new_v4()));
        write_symbolic_icon(&folder).unwrap();
        // Again, as in a second start.
        write_symbolic_icon(&folder).unwrap();
        let icon = std::fs::read_to_string(folder.join("dukto_tray-symbolic.svg")).unwrap();
        std::fs::remove_dir_all(&folder).unwrap();
        let (shorter_name, ending) = SYMBOLIC_ICON.rsplit_once('-').unwrap();
        assert_eq!(ending, "symbolic");
        assert_ne!(
            shorter_name, "dukto",
            "Qt would find the installed app icon"
        );
        assert!(icon.starts_with("<svg"));
    }

    #[derive(Clone, Default)]
    struct FakeTray {
        calls: Arc<Mutex<Vec<String>>>,
        broken: Arc<AtomicBool>,
    }

    impl FakeTray {
        fn take_calls(&self) -> Vec<String> {
            std::mem::take(&mut self.calls.lock().unwrap())
        }
    }

    impl Tray for FakeTray {
        fn set_visible(&self, visible: bool) -> tauri::Result<()> {
            if self.broken.load(Ordering::SeqCst) {
                return Err(std::io::Error::other("broken tray").into());
            }
            self.calls
                .lock()
                .unwrap()
                .push(format!("visible={visible}"));
            Ok(())
        }

        fn set_texts(&self, texts: &NativeText) -> tauri::Result<()> {
            self.calls
                .lock()
                .unwrap()
                .push(format!("{}|{}", texts.open, texts.quit));
            Ok(())
        }
    }

    fn must_not_create() -> tauri::Result<FakeTray> {
        panic!("the tray icon must not be created here")
    }

    #[test]
    fn close_hides_only_when_running_in_background() {
        assert_eq!(close_action(true), CloseAction::Hide);
        assert_eq!(close_action(false), CloseAction::Quit);
    }

    #[test]
    fn tray_is_created_once_and_follows_the_option() {
        let lifecycle = DesktopLifecycle::new(|| Some(true));
        let tray = FakeTray::default();
        let en = native_text(None);

        lifecycle.apply(false, en, must_not_create).unwrap();
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);

        lifecycle.apply(true, en, || Ok(tray.clone())).unwrap();
        assert_eq!(lifecycle.close_action(), CloseAction::Hide);

        lifecycle.apply(false, en, must_not_create).unwrap();
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
        assert_eq!(
            tray.take_calls().last().map(String::as_str),
            Some("visible=false")
        );

        lifecycle.apply(true, en, must_not_create).unwrap();
        assert_eq!(lifecycle.close_action(), CloseAction::Hide);
        assert_eq!(
            tray.take_calls().last().map(String::as_str),
            Some("visible=true")
        );
    }

    #[test]
    fn language_change_updates_the_menu_texts() {
        let lifecycle = DesktopLifecycle::new(|| Some(true));
        let tray = FakeTray::default();
        lifecycle
            .apply(true, native_text(None), || Ok(tray.clone()))
            .unwrap();

        lifecycle
            .apply(true, native_text(Some("pt")), must_not_create)
            .unwrap();

        assert!(tray
            .take_calls()
            .contains(&"Abrir o Dukto|Encerrar o Dukto".to_owned()));
    }

    #[test]
    fn close_quits_when_the_tray_cannot_be_created() {
        let lifecycle = DesktopLifecycle::<FakeTray>::new(|| Some(true));
        let applied = lifecycle.apply(true, native_text(None), || {
            Err(std::io::Error::other("no tray").into())
        });
        assert_eq!(applied, Err("tray unavailable".to_owned()));
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
    }

    #[test]
    fn close_quits_when_the_tray_cannot_be_shown_again() {
        let lifecycle = DesktopLifecycle::new(|| Some(true));
        let tray = FakeTray::default();
        lifecycle
            .apply(true, native_text(None), || Ok(tray.clone()))
            .unwrap();
        lifecycle
            .apply(false, native_text(None), must_not_create)
            .unwrap();
        tray.broken.store(true, Ordering::SeqCst);
        assert_eq!(
            lifecycle.apply(true, native_text(None), must_not_create),
            Err("tray unavailable".to_owned())
        );
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
    }

    /// Settings on disk, as the app loads them.
    struct TestState(AppState);

    impl TestState {
        fn new(run_in_background: bool) -> Self {
            let dir =
                std::env::temp_dir().join(format!("dukto-lifecycle-{}", uuid::Uuid::new_v4()));
            Settings {
                run_in_background,
                ..Settings::default()
            }
            .save(&dir)
            .unwrap();
            let device = DeviceIdentity {
                device_id: "test-id".into(),
                display_name: "test-user".into(),
                hostname: "test-host".into(),
                platform: "macos".into(),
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

    fn no_tray(_: &NativeText) -> tauri::Result<FakeTray> {
        Err(std::io::Error::other("no tray").into())
    }

    fn unavailable() -> Result<(), String> {
        Err("tray unavailable".to_owned())
    }

    #[test]
    fn turning_on_without_a_tray_goes_back_to_off_every_time() {
        let state = TestState::new(false);
        let lifecycle = DesktopLifecycle::new(|| Some(true));
        for _ in 0..2 {
            assert_eq!(
                lifecycle.set_run_in_background(&state.0, true, no_tray),
                unavailable()
            );
            assert_eq!(state.saved(), (false, false));
            assert_eq!(lifecycle.close_action(), CloseAction::Quit);
        }

        let tray = FakeTray::default();
        lifecycle
            .set_run_in_background(&state.0, true, |_| Ok(tray))
            .unwrap();
        assert_eq!(state.saved(), (true, true));
        assert_eq!(lifecycle.close_action(), CloseAction::Hide);
    }

    #[test]
    fn turning_on_goes_back_to_off_when_the_desktop_shows_no_tray_icons() {
        let state = TestState::new(false);
        let lifecycle = DesktopLifecycle::new(|| Some(false));
        assert_eq!(
            lifecycle.set_run_in_background(&state.0, true, |_| Ok(FakeTray::default())),
            unavailable()
        );
        assert_eq!(state.saved(), (false, false));
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
        lifecycle
            .set_run_in_background(&state.0, false, |_| Ok(FakeTray::default()))
            .unwrap();
    }

    #[test]
    fn closing_quits_while_the_panel_that_shows_the_icon_is_gone() {
        static PANEL: AtomicBool = AtomicBool::new(false);
        let state = TestState::new(true);
        let lifecycle = DesktopLifecycle::new(|| Some(PANEL.load(Ordering::SeqCst)));
        lifecycle
            .apply_saved(&state.0, |_| Ok(FakeTray::default()))
            .unwrap();
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
        assert_eq!(state.saved(), (true, true));

        PANEL.store(true, Ordering::SeqCst);
        assert_eq!(lifecycle.close_action(), CloseAction::Hide);

        PANEL.store(false, Ordering::SeqCst);
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);

        // An option that went back to off stays off when the panel returns.
        assert_eq!(
            lifecycle.set_run_in_background(&state.0, true, no_tray),
            unavailable()
        );
        assert_eq!(state.saved(), (false, false));
        PANEL.store(true, Ordering::SeqCst);
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
    }

    #[test]
    fn a_slow_desktop_does_not_change_the_last_answer() {
        static ANSWER: Mutex<Option<bool>> = Mutex::new(None);
        let state = TestState::new(false);
        let lifecycle = DesktopLifecycle::new(|| *ANSWER.lock().unwrap());

        // Without an earlier answer, the service is there and only slow.
        lifecycle
            .set_run_in_background(&state.0, true, |_| Ok(FakeTray::default()))
            .unwrap();
        assert_eq!(state.saved(), (true, true));
        assert_eq!(lifecycle.close_action(), CloseAction::Hide);
        assert_eq!(lifecycle.background_status(&state.0), "on");

        *ANSWER.lock().unwrap() = Some(true);
        assert_eq!(lifecycle.close_action(), CloseAction::Hide);
        *ANSWER.lock().unwrap() = None;
        assert_eq!(lifecycle.close_action(), CloseAction::Hide);

        *ANSWER.lock().unwrap() = Some(false);
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
        *ANSWER.lock().unwrap() = None;
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
        assert_eq!(lifecycle.background_status(&state.0), "trayUnavailable");
    }

    #[test]
    fn status_is_on_only_while_closing_keeps_the_app() {
        static PANEL: AtomicBool = AtomicBool::new(true);
        let state = TestState::new(true);
        let lifecycle = DesktopLifecycle::new(|| Some(PANEL.load(Ordering::SeqCst)));
        assert_eq!(lifecycle.apply_saved(&state.0, no_tray), unavailable());
        assert_eq!(lifecycle.background_status(&state.0), "trayUnavailable");

        lifecycle
            .apply_saved(&state.0, |_| Ok(FakeTray::default()))
            .unwrap();
        assert_eq!(lifecycle.background_status(&state.0), "on");
        PANEL.store(false, Ordering::SeqCst);
        assert_eq!(lifecycle.background_status(&state.0), "trayUnavailable");
        assert_eq!(state.saved(), (true, true));
        PANEL.store(true, Ordering::SeqCst);
        assert_eq!(lifecycle.background_status(&state.0), "on");

        lifecycle
            .set_run_in_background(&state.0, false, no_tray)
            .unwrap();
        assert_eq!(lifecycle.background_status(&state.0), "off");
        PANEL.store(false, Ordering::SeqCst);
        assert_eq!(lifecycle.background_status(&state.0), "off");
    }

    #[test]
    fn turning_on_goes_back_to_off_when_the_icon_cannot_be_shown_again() {
        let state = TestState::new(false);
        let lifecycle = DesktopLifecycle::new(|| Some(true));
        let tray = FakeTray::default();
        lifecycle
            .set_run_in_background(&state.0, true, |_| Ok(tray.clone()))
            .unwrap();
        tray.broken.store(true, Ordering::SeqCst);
        for _ in 0..2 {
            assert_eq!(
                lifecycle.set_run_in_background(&state.0, true, no_tray),
                unavailable()
            );
            assert_eq!(state.saved(), (false, false));
            assert_eq!(lifecycle.close_action(), CloseAction::Quit);
        }
    }

    #[test]
    fn turning_off_succeeds_when_the_icon_cannot_be_hidden() {
        let state = TestState::new(false);
        let lifecycle = DesktopLifecycle::new(|| Some(true));
        let tray = FakeTray::default();
        lifecycle
            .set_run_in_background(&state.0, true, |_| Ok(tray.clone()))
            .unwrap();
        tray.broken.store(true, Ordering::SeqCst);

        assert_eq!(
            lifecycle.set_run_in_background(&state.0, false, no_tray),
            Ok(())
        );
        assert_eq!(state.saved(), (false, false));
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
    }

    #[test]
    fn startup_and_language_changes_keep_the_saved_option_without_a_tray() {
        let state = TestState::new(true);
        let lifecycle = DesktopLifecycle::new(|| Some(true));
        assert_eq!(lifecycle.apply_saved(&state.0, no_tray), unavailable());
        assert_eq!(state.saved(), (true, true));

        assert_eq!(
            lifecycle.set_language(&state.0, "pt".into(), no_tray),
            Ok(())
        );
        assert_eq!(state.saved(), (true, true));
        assert_eq!(state.0.get_settings().language.as_deref(), Some("pt"));
        assert_eq!(lifecycle.close_action(), CloseAction::Quit);
    }

    /// Close a window through the event loop and report whether that ended
    /// the app. The mock runtime ends the app when its last window closes.
    fn closing_ends_the_app(label: &str, hides_on_close: bool) -> bool {
        let app = mock_builder()
            .build(mock_context(noop_assets()))
            .expect("failed to build the mock app");
        let lifecycle = DesktopLifecycle::<DesktopTray<MockRuntime>>::new(|| Some(true));
        lifecycle
            .hides_on_close
            .store(hides_on_close, Ordering::SeqCst);
        app.manage(lifecycle);
        #[cfg(target_os = "macos")]
        let dock_changes = {
            let changes = test_support::DockChanges::default();
            app.manage(test_support::DockChanges(changes.0.clone()));
            changes.0
        };
        let window = WebviewWindowBuilder::new(&app, label, Default::default())
            .build()
            .unwrap();

        let survived = Arc::new(AtomicBool::new(false));
        let observed = survived.clone();
        #[cfg(target_os = "macos")]
        let hides = label == MAIN_WINDOW && hides_on_close;
        app.run(move |app, event| {
            handle_run_event(app, &event);
            match event {
                RunEvent::Ready => window.close().unwrap(),
                RunEvent::MainEventsCleared if !observed.swap(true, Ordering::SeqCst) => {
                    #[cfg(target_os = "macos")]
                    if hides {
                        show_main_window(app);
                    }
                    window.destroy().unwrap();
                }
                _ => {}
            }
        });
        // Dukto leaves the Dock only when closing hides the window, and comes
        // back with it. Without the option, the app ends before a round of events.
        #[cfg(target_os = "macos")]
        {
            let expected: &[bool] = if hides { &[false, true] } else { &[] };
            assert_eq!(*dock_changes.lock().unwrap(), expected);
        }
        !survived.load(Ordering::SeqCst)
    }

    #[test]
    fn closing_the_main_window_keeps_the_app_running_in_background() {
        assert!(!closing_ends_the_app("main", true));
    }

    #[test]
    fn closing_the_main_window_quits_when_the_option_is_off() {
        assert!(closing_ends_the_app("main", false));
    }

    /// Both windows are open, so intercepting the wrong one would hide `main`
    /// and keep `other`. The app only ends if `other` was really closed.
    #[test]
    fn closing_another_window_is_never_intercepted() {
        let app = mock_builder()
            .build(mock_context(noop_assets()))
            .expect("failed to build the mock app");
        let lifecycle = DesktopLifecycle::<DesktopTray<MockRuntime>>::new(|| Some(true));
        lifecycle.hides_on_close.store(true, Ordering::SeqCst);
        app.manage(lifecycle);
        let [main, other] = [MAIN_WINDOW, "other"].map(|label| {
            WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap()
        });

        let idle_rounds = Arc::new(Mutex::new(0));
        let observed = idle_rounds.clone();
        app.run(move |app, event| {
            handle_run_event(app, &event);
            match event {
                RunEvent::Ready => other.close().unwrap(),
                RunEvent::MainEventsCleared => {
                    let mut rounds = observed.lock().unwrap();
                    *rounds += 1;
                    if *rounds == 1 {
                        main.destroy().unwrap();
                    } else {
                        other.destroy().unwrap();
                    }
                }
                _ => {}
            }
        });
        assert_eq!(*idle_rounds.lock().unwrap(), 1);
    }

    #[cfg(target_os = "macos")]
    fn token(activity: &BackgroundActivity) -> Option<*const ()> {
        let token = activity.0.lock().unwrap();
        token
            .as_ref()
            .map(|token| objc2::rc::Retained::as_ptr(&token.0).cast())
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn app_nap_activity_does_not_outlive_a_tray_failure() {
        let en = native_text(None);
        let lifecycle = DesktopLifecycle::<FakeTray>::new(|| Some(true));
        assert_eq!(lifecycle.apply(true, en, || no_tray(en)), unavailable());
        assert!(token(&lifecycle.activity).is_none());

        let lifecycle = DesktopLifecycle::new(|| Some(true));
        let tray = FakeTray::default();
        lifecycle.apply(true, en, || Ok(tray.clone())).unwrap();
        assert!(token(&lifecycle.activity).is_some());
        tray.broken.store(true, Ordering::SeqCst);
        assert_eq!(lifecycle.apply(true, en, must_not_create), unavailable());
        assert!(token(&lifecycle.activity).is_none());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn app_nap_activity_is_held_once_and_released() {
        let lifecycle = DesktopLifecycle::new(|| Some(true));
        let tray = FakeTray::default();
        let en = native_text(None);
        assert!(token(&lifecycle.activity).is_none());

        lifecycle.apply(true, en, || Ok(tray)).unwrap();
        let first = token(&lifecycle.activity);
        assert!(first.is_some());
        lifecycle.apply(true, en, must_not_create).unwrap();
        assert_eq!(token(&lifecycle.activity), first);

        lifecycle.apply(false, en, must_not_create).unwrap();
        assert!(token(&lifecycle.activity).is_none());
        lifecycle.apply(false, en, must_not_create).unwrap();
        assert!(token(&lifecycle.activity).is_none());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn app_nap_activity_lets_the_mac_sleep() {
        use objc2_foundation::NSActivityOptions;
        assert!(!BackgroundActivity::OPTIONS.intersects(NSActivityOptions::IdleSystemSleepDisabled));
        assert!(
            !BackgroundActivity::OPTIONS.intersects(NSActivityOptions::IdleDisplaySleepDisabled)
        );
        // NSActivityUserInitiated without its idle system sleep bit.
        assert_eq!(BackgroundActivity::OPTIONS.0, 0x00EF_FFFF);
    }
}
