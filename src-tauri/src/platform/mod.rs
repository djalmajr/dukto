// Platform module — OS integration helpers.

#[cfg(feature = "app-common")]
pub mod android_background;

#[cfg(target_os = "android")]
pub mod android_destination;

#[cfg(target_os = "ios")]
pub mod ios_power;

#[cfg(all(
    feature = "desktop",
    not(any(target_os = "ios", target_os = "android"))
))]
pub mod desktop_lifecycle;
