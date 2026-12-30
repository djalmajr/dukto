// Platform module — OS integration helpers.

#[cfg(feature = "app-common")]
pub mod android_background;

#[cfg(target_os = "android")]
pub mod android_destination;

#[cfg(target_os = "android")]
pub mod android_system_bars;

#[cfg(target_os = "ios")]
pub mod ios_app_state;

#[cfg(target_os = "ios")]
pub mod ios_backup;

#[cfg(target_os = "ios")]
pub mod ios_power;

#[cfg(any(target_os = "ios", all(test, unix)))]
pub mod ios_screens;

#[cfg(all(target_os = "macos", feature = "desktop"))]
pub mod mac_folder_access;

#[cfg(all(
    feature = "desktop",
    not(any(target_os = "ios", target_os = "android"))
))]
pub mod desktop_lifecycle;

#[cfg(all(
    feature = "desktop",
    any(
        target_os = "linux",
        target_os = "windows",
        all(test, target_os = "macos")
    )
))]
pub mod desktop_notification;
