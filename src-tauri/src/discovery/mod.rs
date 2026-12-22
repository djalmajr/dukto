#[cfg(not(target_os = "ios"))]
pub mod mdns;
#[cfg(target_os = "ios")]
#[path = "mdns_ios.rs"]
pub mod mdns;

// The iOS discovery only uses APIs that macOS also has, so its tests run on a Mac.
#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
mod dns_sd;
#[cfg(all(test, target_os = "macos"))]
#[allow(dead_code)]
mod mdns_ios;
pub mod types;
