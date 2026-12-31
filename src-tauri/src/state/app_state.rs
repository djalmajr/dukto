use dashmap::DashMap;
use iroh::SecretKey;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use super::device::DeviceIdentity;
use super::internet_session::RemoteSessionRegistry;
use super::settings::{Settings, UsageSharing, USAGE_SHARING_VERSION};
use crate::discovery::types::PeerInfo;
use crate::internet::endpoint::InternetEndpoint;
use crate::transfer::cancellation::TransferRegistry;
use crate::usage::UsageStore;

/// Info about an active or completed transfer.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferInfo {
    pub transfer_id: String,
}

/// Centralized runtime state shared across Tauri commands.
pub struct AppState {
    device: Mutex<DeviceIdentity>,
    pub peers: DashMap<String, PeerInfo>,
    pub transfers: DashMap<String, TransferInfo>,
    #[cfg(target_os = "ios")]
    pub local_network_denied: std::sync::atomic::AtomicBool,
    pub settings: Mutex<Settings>,
    pub data_dir: PathBuf,
    pub transfer_registry: Arc<TransferRegistry>,
    pub remote_sessions: Arc<RemoteSessionRegistry>,
    pub internet_secret_key: SecretKey,
    pub internet_endpoint: tokio::sync::OnceCell<InternetEndpoint>,
    pub usage: Arc<UsageStore>,
}

impl AppState {
    pub fn new(mut device: DeviceIdentity, data_dir: PathBuf) -> Self {
        let settings = Settings::load(&data_dir);
        // Before the receiver starts: restore the security-scoped access
        // for the saved folder on the sandboxed Mac App Store version.
        #[cfg(all(target_os = "macos", feature = "desktop"))]
        let settings = {
            let mut settings = settings;
            crate::platform::mac_folder_access::restore_destination_bookmark(
                &data_dir,
                &mut settings,
            );
            settings
        };
        if let Some(display_name) = settings
            .display_name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
        {
            device.display_name = display_name.to_string();
        }
        let usage = UsageStore::load(
            &data_dir,
            settings.usage_sharing_for(USAGE_SHARING_VERSION).enabled,
        );
        Self {
            device: Mutex::new(device),
            peers: DashMap::new(),
            transfers: DashMap::new(),
            #[cfg(target_os = "ios")]
            local_network_denied: Default::default(),
            settings: Mutex::new(settings),
            data_dir,
            transfer_registry: Arc::new(TransferRegistry::default()),
            remote_sessions: Arc::new(RemoteSessionRegistry::default()),
            internet_secret_key: SecretKey::generate(),
            internet_endpoint: tokio::sync::OnceCell::new(),
            usage,
        }
    }

    /// A device other than this one was found. The store counts it only
    /// while sharing is on.
    pub fn record_found_device(&self) {
        self.usage.record_found_device();
    }

    pub fn get_settings(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }

    pub fn get_device(&self) -> DeviceIdentity {
        self.device.lock().unwrap().clone()
    }

    pub fn update_display_name(
        &self,
        display_name: &str,
    ) -> Result<DeviceIdentity, Box<dyn std::error::Error>> {
        let display_name = display_name.trim();
        if display_name.is_empty() {
            return Err("Display name cannot be empty".into());
        }
        if display_name.chars().count() > 64 {
            return Err("Display name cannot exceed 64 characters".into());
        }
        if display_name.chars().any(char::is_control) {
            return Err("Display name cannot contain control characters".into());
        }

        self.update_settings(|settings| {
            settings.display_name = Some(display_name.to_string());
        })?;

        let mut device = self.device.lock().unwrap();
        device.display_name = display_name.to_string();
        Ok(device.clone())
    }

    pub fn update_settings<F>(&self, f: F) -> Result<(), Box<dyn std::error::Error>>
    where
        F: FnOnce(&mut Settings),
    {
        let mut settings = self.settings.lock().unwrap();
        f(&mut settings);
        settings.save(&self.data_dir)?;
        Ok(())
    }

    pub fn set_run_in_background(&self, enabled: bool) -> Result<(), String> {
        self.update_settings(|settings| settings.run_in_background = enabled)
            .map_err(|error| error.to_string())
    }

    pub fn usage_sharing(&self) -> UsageSharing {
        self.get_settings().usage_sharing_for(USAGE_SHARING_VERSION)
    }

    pub fn usage_last_sent_day(&self) -> Option<String> {
        self.get_settings().usage_last_sent_day
    }

    /// Save the UTC day of a report that was sent. The settings lock is held
    /// for the whole read, save, and write-back, like `set_usage_sharing`.
    /// Returns false when the save fails, so the caller does not send.
    pub fn record_usage_sent_day(&self, day: &str) -> bool {
        self.save_usage_last_sent_day(Some(day.to_owned()))
    }

    /// Put back the value the last day sent had before an attempt saved
    /// today. If the save fails, the day is lost, which is accepted over
    /// sending the day twice.
    pub fn restore_usage_last_sent_day(&self, previous: Option<String>) {
        self.save_usage_last_sent_day(previous);
    }

    fn save_usage_last_sent_day(&self, day: Option<String>) -> bool {
        let mut settings = self.settings.lock().unwrap();
        let mut next = settings.clone();
        next.usage_last_sent_day = day;
        if let Err(error) = next.save(&self.data_dir) {
            tracing::debug!(%error, "Could not save the usage last-sent day");
            return false;
        }
        *settings = next;
        true
    }

    /// Whether a device other than this one is listed at this moment.
    pub fn has_other_peer(&self) -> bool {
        let own_id = self.get_device().device_id;
        self.peers
            .iter()
            .any(|peer| peer.value().device_id != own_id)
    }

    /// Saves an answer for the present list version and returns what it saved.
    /// The lock is held for the whole change, so a change of another setting
    /// between reading and writing cannot be lost. A failed save keeps the
    /// settings already in memory, so the answer is not shown as given until
    /// the file holds it.
    ///
    /// Turning it off erases the totals first and saves the answer second.
    /// A crash between the two leaves the settings still on with no file,
    /// which can only undercount; the other order could leave totals of a
    /// person who said no for a later "yes" to pick up. A failed erase is
    /// an error of the change and the answer stays on, so the switch never
    /// says "off" with totals still on disk. A failed save after the erase
    /// also leaves the answer on, so counting resumes from zero instead of
    /// staying paused until the next start.
    pub fn set_usage_sharing(&self, enabled: bool) -> Result<UsageSharing, String> {
        let mut settings = self.settings.lock().unwrap();
        // After a failed "no", counting goes on only for a person who said yes before.
        let was_enabled = settings.usage_sharing_for(USAGE_SHARING_VERSION).enabled;
        if !enabled {
            self.usage.pause();
            if let Err(error) = self.usage.erase_file() {
                if was_enabled {
                    self.usage.resume();
                }
                return Err(error.to_string());
            }
            self.usage.clear();
        }
        let mut next = settings.clone();
        next.answer_usage_sharing(enabled, USAGE_SHARING_VERSION);
        if let Err(error) = next.save(&self.data_dir) {
            if !enabled && was_enabled {
                self.usage.resume();
            }
            return Err(error.to_string());
        }
        *settings = next;
        if enabled {
            self.usage.activate();
            // A device found before the "yes" counts at once.
            let own_id = self.get_device().device_id;
            if self
                .peers
                .iter()
                .any(|peer| peer.value().device_id != own_id)
            {
                self.record_found_device();
            }
        }
        Ok(settings.usage_sharing_for(USAGE_SHARING_VERSION))
    }

    #[cfg(feature = "e2e")]
    pub fn reset_usage_sharing_for_e2e(&self) {
        let _ = self.update_settings(|settings| {
            settings.usage_answered_version = 0;
            settings.usage_accepted_version = 0;
        });
        self.usage.pause();
        let _ = self.usage.erase_file();
        self.usage.clear();
    }

    pub fn set_language(&self, language: String) -> Result<(), String> {
        if !crate::native_text::is_supported(&language) {
            return Err("unsupported language".to_owned());
        }
        // The interface sends the language every time it opens.
        if self.get_settings().language.as_deref() == Some(language.as_str()) {
            return Ok(());
        }
        self.update_settings(|settings| settings.language = Some(language))
            .map_err(|error| error.to_string())
    }

    /// Insert or update a peer from discovery.
    pub fn upsert_peer(&self, mut peer: PeerInfo) {
        let device_id = peer.device_id.clone();
        match self.peers.entry(device_id.clone()) {
            dashmap::mapref::entry::Entry::Occupied(mut entry) => {
                for address in &entry.get().addresses {
                    if !peer.addresses.contains(address) {
                        peer.addresses.push(*address);
                    }
                }
                entry.insert(peer);
            }
            dashmap::mapref::entry::Entry::Vacant(entry) => {
                entry.insert(peer);
            }
        }
        if device_id != self.get_device().device_id {
            self.record_found_device();
        }
    }

    /// Remove a peer by fullname (mDNS service name contains device_id).
    pub fn remove_peer_by_fullname(&self, fullname: &str) {
        self.peers
            .retain(|device_id, _| !fullname.contains(device_id.as_str()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::IpAddr;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("duto-appstate-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_device() -> DeviceIdentity {
        DeviceIdentity {
            device_id: "test-id".into(),
            display_name: "test-user".into(),
            hostname: "test-host".into(),
            platform: "macos".into(),
        }
    }

    fn make_state() -> AppState {
        AppState::new(make_device(), temp_dir())
    }

    fn make_peer(id: &str, name: &str) -> PeerInfo {
        PeerInfo {
            device_id: id.into(),
            display_name: name.into(),
            hostname: format!("{}.local", id),
            platform: "macos".into(),
            addresses: vec!["192.168.1.10".parse::<IpAddr>().unwrap()],
            port: 4242,
            protocol_version: "0.1".into(),
        }
    }

    #[test]
    fn app_state_holds_device_identity() {
        let state = make_state();
        assert_eq!(state.get_device().device_id, "test-id");
    }

    #[test]
    fn app_state_peers_starts_empty() {
        let state = make_state();
        assert!(state.peers.is_empty());
    }

    #[test]
    fn upsert_peer_inserts_new() {
        let state = make_state();
        state.upsert_peer(make_peer("peer-1", "Alice"));

        assert_eq!(state.peers.len(), 1);
        assert_eq!(state.peers.get("peer-1").unwrap().display_name, "Alice");
    }

    #[test]
    fn upsert_peer_updates_existing() {
        let state = make_state();
        state.upsert_peer(make_peer("peer-1", "Alice"));
        state.upsert_peer(make_peer("peer-1", "Alice Updated"));

        assert_eq!(state.peers.len(), 1);
        assert_eq!(
            state.peers.get("peer-1").unwrap().display_name,
            "Alice Updated"
        );
    }

    #[test]
    fn upsert_peer_preserves_addresses_from_previous_mdns_resolutions() {
        let state = make_state();
        let mut ipv4_peer = make_peer("peer-1", "Alice");
        ipv4_peer.addresses = vec!["192.168.1.10".parse().unwrap()];
        state.upsert_peer(ipv4_peer);

        let mut ipv6_peer = make_peer("peer-1", "Alice Updated");
        ipv6_peer.addresses = vec!["fe80::1234".parse().unwrap()];
        state.upsert_peer(ipv6_peer);

        let peer = state.peers.get("peer-1").unwrap();
        assert_eq!(peer.display_name, "Alice Updated");
        assert_eq!(
            peer.addresses,
            vec![
                "fe80::1234".parse::<IpAddr>().unwrap(),
                "192.168.1.10".parse::<IpAddr>().unwrap(),
            ]
        );
    }

    #[test]
    fn remove_peer_by_fullname_works() {
        let state = make_state();
        state.upsert_peer(make_peer("peer-1", "Alice"));
        state.upsert_peer(make_peer("peer-2", "Bob"));

        assert_eq!(state.peers.len(), 2);

        state.remove_peer_by_fullname("peer-1._duto._tcp.local.");
        assert_eq!(state.peers.len(), 1);
        assert!(state.peers.get("peer-1").is_none());
        assert!(state.peers.get("peer-2").is_some());
    }

    #[test]
    fn remove_peer_by_fullname_no_match_keeps_all() {
        let state = make_state();
        state.upsert_peer(make_peer("peer-1", "Alice"));

        state.remove_peer_by_fullname("unknown._duto._tcp.local.");
        assert_eq!(state.peers.len(), 1);
    }

    #[test]
    fn settings_persist_via_update() {
        let state = make_state();
        state
            .update_settings(|s| {
                s.destination_dir = "/custom/path".into();
            })
            .unwrap();

        let loaded = state.get_settings();
        assert_eq!(loaded.destination_dir, "/custom/path");
    }

    #[test]
    fn saved_display_name_overrides_the_system_identity() {
        let dir = temp_dir();
        let settings = Settings {
            display_name: Some("Djalma's phone".into()),
            ..Settings::default()
        };
        settings.save(&dir).unwrap();

        let state = AppState::new(make_device(), dir.clone());

        assert_eq!(state.get_device().display_name, "Djalma's phone");
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn updating_display_name_changes_the_runtime_identity_and_persists_it() {
        let state = make_state();

        let device = state.update_display_name("  My Galaxy  ").unwrap();

        assert_eq!(device.display_name, "My Galaxy");
        assert_eq!(state.get_device().display_name, "My Galaxy");
        assert_eq!(
            state.get_settings().display_name.as_deref(),
            Some("My Galaxy")
        );
    }

    #[test]
    fn run_in_background_choice_is_persisted() {
        let state = make_state();
        for enabled in [false, true] {
            state.set_run_in_background(enabled).unwrap();
            assert_eq!(state.get_settings().run_in_background, enabled);
            assert_eq!(Settings::load(&state.data_dir).run_in_background, enabled);
        }
    }

    #[test]
    fn usage_sharing_answers_persist_and_roundtrip() {
        let state = make_state();
        assert_eq!(
            state.usage_sharing(),
            UsageSharing {
                ask: true,
                enabled: false
            }
        );
        assert_eq!(
            state.set_usage_sharing(true).unwrap(),
            UsageSharing {
                ask: false,
                enabled: true
            }
        );
        assert_eq!(
            Settings::load(&state.data_dir).usage_sharing_for(1),
            UsageSharing {
                ask: false,
                enabled: true
            }
        );
        assert_eq!(
            state.set_usage_sharing(false).unwrap(),
            UsageSharing {
                ask: false,
                enabled: false
            }
        );
        assert_eq!(Settings::load(&state.data_dir).usage_accepted_version, 0);
        assert_eq!(Settings::load(&state.data_dir).usage_answered_version, 1);
    }

    #[test]
    fn last_sent_day_survives_a_turn_off_and_on_in_the_same_day() {
        let state = make_state();
        state.set_usage_sharing(true).unwrap();
        assert!(state.record_usage_sent_day("2026-12-29"));
        assert_eq!(state.usage_last_sent_day().as_deref(), Some("2026-12-29"));
        state.set_usage_sharing(false).unwrap();
        assert_eq!(state.usage_last_sent_day().as_deref(), Some("2026-12-29"));
        state.set_usage_sharing(true).unwrap();
        assert_eq!(state.usage_last_sent_day().as_deref(), Some("2026-12-29"));
        assert_eq!(
            Settings::load(&state.data_dir)
                .usage_last_sent_day
                .as_deref(),
            Some("2026-12-29")
        );
    }

    #[test]
    fn usage_sharing_save_failure_keeps_the_previous_answer() {
        let state = make_state();
        state.set_usage_sharing(true).unwrap();
        // A folder in the way makes the next save fail on every system.
        std::fs::create_dir(state.data_dir.join("settings.json.tmp")).unwrap();
        assert!(state.set_usage_sharing(false).is_err());
        assert_eq!(
            state.usage_sharing(),
            UsageSharing {
                ask: false,
                enabled: true
            }
        );
        assert_eq!(Settings::load(&state.data_dir).usage_accepted_version, 1);
    }

    #[test]
    fn usage_sharing_does_not_lose_a_change_made_at_the_same_time() {
        // One thread writes the folder many times in order; the others
        // only change the answer. The lock is held for the whole read,
        // save, and write-back of each change, so no folder write can be
        // lost between them and the writer's last value always lands.
        let state = std::sync::Arc::new(make_state());
        let writer = {
            let state = std::sync::Arc::clone(&state);
            std::thread::spawn(move || {
                for round in 0..200 {
                    state
                        .update_settings(|settings| {
                            settings.destination_dir = format!("/concurrent/{round}")
                        })
                        .unwrap();
                }
            })
        };
        let mut toggles = Vec::new();
        for _ in 0..8 {
            let state = std::sync::Arc::clone(&state);
            toggles.push(std::thread::spawn(move || {
                for round in 0..200 {
                    state.set_usage_sharing(round % 2 == 0).unwrap();
                }
            }));
        }
        writer.join().unwrap();
        for handle in toggles {
            handle.join().unwrap();
        }
        let loaded = Settings::load(&state.data_dir);
        assert_eq!(loaded.destination_dir, "/concurrent/199");
        // The last usage answer wins, whichever thread it was.
        assert_eq!(loaded.usage_answered_version, 1);
        assert!(loaded.usage_accepted_version == 0 || loaded.usage_accepted_version == 1);
        assert_eq!(state.get_settings().destination_dir, "/concurrent/199");
    }

    #[test]
    fn turning_usage_off_erases_the_totals_and_a_turn_back_starts_from_zero() {
        let state = make_state();
        state.set_usage_sharing(true).unwrap();
        state.usage.record_completed();
        state.usage.flush().unwrap();
        assert_eq!(state.usage.snapshot().totals.transfers.completed, 1);
        assert!(state.data_dir.join("usage.json").exists());

        state.set_usage_sharing(false).unwrap();
        assert_eq!(
            state.usage.snapshot(),
            crate::usage::UsageSnapshot::default()
        );
        assert!(!state.data_dir.join("usage.json").exists());

        state.set_usage_sharing(true).unwrap();
        assert_eq!(
            state.usage.snapshot(),
            crate::usage::UsageSnapshot::default()
        );
    }

    #[test]
    fn a_failed_erase_keeps_the_answer_on() {
        let state = make_state();
        state.set_usage_sharing(true).unwrap();
        // A folder in the way makes the erase fail on every system.
        std::fs::create_dir(state.data_dir.join("usage.json")).unwrap();
        assert!(state.set_usage_sharing(false).is_err());
        assert_eq!(
            state.usage_sharing(),
            UsageSharing {
                ask: false,
                enabled: true
            }
        );
        assert_eq!(Settings::load(&state.data_dir).usage_accepted_version, 1);
    }

    #[test]
    fn a_failed_save_after_the_erase_resumes_counting_from_zero() {
        let state = make_state();
        state.set_usage_sharing(true).unwrap();
        state.usage.record_completed();
        state.usage.flush().unwrap();
        assert_eq!(state.usage.snapshot().totals.transfers.completed, 1);
        // A folder in the way makes the settings save fail on every system.
        std::fs::create_dir(state.data_dir.join("settings.json.tmp")).unwrap();
        assert!(state.set_usage_sharing(false).is_err());
        assert!(state.usage_sharing().enabled);
        // The totals were erased and the answer stayed "yes": counting
        // goes on, from zero.
        state.usage.record_completed();
        assert_eq!(state.usage.snapshot().totals.transfers.completed, 1);
        std::fs::remove_dir(state.data_dir.join("settings.json.tmp")).ok();
    }

    #[test]
    fn a_first_no_that_fails_to_save_never_starts_the_counting() {
        // The settings cannot be saved, and then the totals cannot be erased.
        for in_the_way in ["settings.json.tmp", "usage.json"] {
            let state = make_state();
            std::fs::create_dir_all(state.data_dir.join(in_the_way)).unwrap();
            assert!(state.set_usage_sharing(false).is_err());
            assert!(!state.usage_sharing().enabled);
            state.usage.record_completed();
            assert_eq!(
                state.usage.snapshot(),
                crate::usage::UsageSnapshot::default()
            );
        }
    }

    #[test]
    fn enabling_with_a_device_already_listed_counts_it_at_once() {
        let state = make_state();
        state.upsert_peer(make_peer("peer-1", "Alice"));
        assert_eq!(
            state.usage.snapshot(),
            crate::usage::UsageSnapshot::default()
        );
        state.set_usage_sharing(true).unwrap();
        assert!(state.usage.snapshot().totals.found_device);
    }

    #[test]
    fn discovery_counts_only_other_devices_and_only_while_enabled() {
        let state = make_state();
        state.upsert_peer(make_peer("peer-1", "Alice"));
        assert_eq!(
            state.usage.snapshot(),
            crate::usage::UsageSnapshot::default()
        );

        // Enabling counts the device already listed, not the next one.
        state.set_usage_sharing(true).unwrap();
        assert!(state.usage.snapshot().totals.found_device);
    }

    #[test]
    fn this_devices_own_announcement_is_not_a_found_device() {
        let state = make_state();
        state.set_usage_sharing(true).unwrap();
        state.upsert_peer(make_peer("test-id", "Me"));
        assert!(!state.usage.snapshot().totals.found_device);
    }

    #[test]
    fn supported_languages_are_persisted() {
        let state = make_state();
        for language in ["en", "pt", "es"] {
            state.set_language(language.into()).unwrap();
            assert_eq!(state.get_settings().language.as_deref(), Some(language));
            assert_eq!(
                Settings::load(&state.data_dir).language.as_deref(),
                Some(language)
            );
        }
    }

    #[test]
    fn language_is_written_only_when_it_changes() {
        let state = make_state();
        let file = state.data_dir.join("settings.json");
        state.set_language("pt".into()).unwrap();

        std::fs::write(&file, "untouched").unwrap();
        state.set_language("pt".into()).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "untouched");

        state.set_language("es".into()).unwrap();
        assert_eq!(
            Settings::load(&state.data_dir).language.as_deref(),
            Some("es")
        );
    }

    #[test]
    fn unsupported_language_is_rejected_without_changes() {
        let state = make_state();
        state.set_language("pt".into()).unwrap();
        for language in ["fr", "", "PT", "pt-BR", " en", "en\0"] {
            assert_eq!(
                state.set_language(language.into()),
                Err("unsupported language".to_owned())
            );
            assert_eq!(state.get_settings().language.as_deref(), Some("pt"));
            assert_eq!(
                Settings::load(&state.data_dir).language.as_deref(),
                Some("pt")
            );
        }
    }
}
