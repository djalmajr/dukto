#[cfg(not(any(target_os = "ios", feature = "e2e")))]
pub mod mdns;
#[cfg(target_os = "ios")]
#[path = "mdns_ios.rs"]
pub mod mdns;

#[cfg(all(feature = "e2e", not(target_os = "ios")))]
#[path = "mdns.rs"]
mod lan;
/// The same discovery, which a test run can also leave off.
#[cfg(all(feature = "e2e", not(target_os = "ios")))]
pub mod mdns {
    pub use super::lan::{DiscoveryEvent, MdnsDiscovery};
    use crate::state::device::DeviceIdentity;

    pub struct DiscoveryHandle(Option<super::lan::DiscoveryHandle>);

    impl DiscoveryHandle {
        pub fn new(discovery: MdnsDiscovery) -> Self {
            Self(Some(super::lan::DiscoveryHandle::new(discovery)))
        }

        /// Nothing is announced and no device is found.
        pub fn off() -> Self {
            Self(None)
        }

        pub fn shutdown(&self) {
            if let Some(discovery) = &self.0 {
                discovery.shutdown();
            }
        }

        pub fn update_identity(
            &self,
            device: &DeviceIdentity,
        ) -> Result<(), Box<dyn std::error::Error>> {
            match &self.0 {
                Some(discovery) => discovery.update_identity(device),
                None => Ok(()),
            }
        }
    }
}

// The iOS discovery only uses APIs that macOS also has, so its tests run on a Mac.
#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
mod dns_sd;
#[cfg(all(test, target_os = "macos"))]
#[allow(dead_code)]
mod mdns_ios;
pub mod types;
