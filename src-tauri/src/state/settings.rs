use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};

const SETTINGS_FILE: &str = "settings.json";
const UNFINISHED_FILE: &str = "settings.json.tmp";
const UNREADABLE_COPY: &str = "settings.json.bak";

/// The version of the usage-information list that the question shows.
pub const USAGE_SHARING_VERSION: u32 = 1;

/// What the question and the Settings switch show about usage sharing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsageSharing {
    pub ask: bool,
    pub enabled: bool,
}

/// Theme preference.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    Light,
    Dark,
    #[default]
    System,
}

/// Persisted user settings.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub destination_dir: String,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub theme: ThemeMode,
    #[serde(default)]
    pub peer_order: Vec<String>,
    /// Whether closing the main window keeps the desktop app receiving.
    #[serde(default = "default_run_in_background")]
    pub run_in_background: bool,
    /// Language of the native texts: `en`, `pt`, or `es`.
    #[serde(default)]
    pub language: Option<String>,
    /// Whether transfers show system notifications.
    #[serde(default = "default_true")]
    pub notifications: bool,
    /// The usage-information list version the person last answered, or 0.
    #[serde(default)]
    pub usage_answered_version: u32,
    /// The usage-information list version the person accepted, or 0 for not sharing.
    #[serde(default)]
    pub usage_accepted_version: u32,
    /// The UTC day (`YYYY-MM-DD`) of the last daily usage report sent, or
    /// none. It lives here, not in `usage.json`, so turning sharing off and
    /// on in one day does not send again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage_last_sent_day: Option<String>,
}

fn default_true() -> bool {
    true
}

/// Linux desktops may not show tray icons, so the option starts off there.
fn default_run_in_background() -> bool {
    cfg!(any(target_os = "macos", target_os = "windows"))
}

impl Default for Settings {
    fn default() -> Self {
        #[cfg(target_os = "ios")]
        let default_dir = dirs::document_dir()
            .or_else(dirs::home_dir)
            .unwrap_or_else(|| PathBuf::from("."));

        #[cfg(target_os = "android")]
        let default_dir = dirs::download_dir()
            .or_else(|| Some(PathBuf::from("/storage/emulated/0/Download")))
            .unwrap_or_else(|| PathBuf::from("."));

        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        let default_dir = dirs::download_dir()
            .or_else(dirs::home_dir)
            .unwrap_or_else(|| PathBuf::from("."));

        Self {
            destination_dir: default_dir.to_string_lossy().to_string(),
            display_name: None,
            theme: ThemeMode::default(),
            peer_order: Vec::new(),
            run_in_background: default_run_in_background(),
            language: None,
            notifications: true,
            usage_answered_version: 0,
            usage_accepted_version: 0,
            usage_last_sent_day: None,
        }
    }
}

impl Settings {
    /// Whether to ask again, and whether sharing is on, for a list version.
    pub fn usage_sharing_for(&self, version: u32) -> UsageSharing {
        UsageSharing {
            ask: self.usage_answered_version < version,
            enabled: self.usage_accepted_version != 0,
        }
    }

    /// Records an answer for a list version.
    pub fn answer_usage_sharing(&mut self, enabled: bool, version: u32) {
        self.usage_answered_version = version;
        self.usage_accepted_version = if enabled { version } else { 0 };
    }
}

impl Settings {
    /// Load settings from data_dir, or return defaults if file doesn't exist.
    pub fn load(data_dir: &Path) -> Self {
        let path = data_dir.join(SETTINGS_FILE);
        #[allow(unused_mut)]
        let mut settings = match std::fs::read_to_string(&path) {
            Ok(content) => serde_json::from_str(&content).map_err(|error| error.to_string()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(error) => Err(error.to_string()),
        }
        .unwrap_or_else(|error| {
            tracing::warn!(%error, "Could not read the settings, using the defaults");
            // The next change writes over the file, so keep what it had.
            if let Err(error) = std::fs::copy(&path, data_dir.join(UNREADABLE_COPY)) {
                tracing::warn!(%error, "Could not copy the unreadable settings");
            }
            Self::default()
        });

        // iOS changes the app-container UUID when it recreates the sandbox.
        // A persisted Documents URL must follow the current container, or the
        // receiver cannot prepare its destination before showing approval.
        #[cfg(target_os = "ios")]
        if let Some(documents) = dirs::document_dir() {
            if let Some(rebased) = rebase_ios_documents_path(&settings.destination_dir, &documents)
            {
                settings.destination_dir = rebased.to_string_lossy().into_owned();
                if let Err(error) = settings.save(data_dir) {
                    tracing::warn!(%error, "Could not persist the current iOS Documents path");
                }
            }
        }

        settings
    }

    /// Save settings to data_dir. The new file replaces the old one only when
    /// it is complete, so an interruption keeps the old one.
    pub fn save(&self, data_dir: &Path) -> Result<(), Box<dyn std::error::Error>> {
        std::fs::create_dir_all(data_dir)?;
        let json = serde_json::to_string_pretty(self)?;
        let unfinished = data_dir.join(UNFINISHED_FILE);
        // This also empties a file left by an interrupted save.
        let mut file = std::fs::File::create(&unfinished)?;
        file.write_all(json.as_bytes())?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&unfinished, data_dir.join(SETTINGS_FILE))?;
        Ok(())
    }
}

#[cfg(any(target_os = "ios", test))]
fn rebase_ios_documents_path(configured: &str, current_documents: &Path) -> Option<PathBuf> {
    let remainder = [
        "/private/var/mobile/Containers/Data/Application/",
        "/var/mobile/Containers/Data/Application/",
    ]
    .iter()
    .find_map(|prefix| configured.strip_prefix(prefix))?;
    let (container_id, suffix) = remainder.split_once("/Documents")?;
    if container_id.is_empty() || container_id.contains('/') {
        return None;
    }
    if !suffix.is_empty() && !suffix.starts_with('/') {
        return None;
    }
    let rebased = if let Some(relative) = suffix.strip_prefix('/') {
        let relative = Path::new(relative);
        if !relative
            .components()
            .all(|component| matches!(component, std::path::Component::Normal(_)))
        {
            return None;
        }
        current_documents.join(relative)
    } else {
        current_documents.to_path_buf()
    };
    (rebased != Path::new(configured)).then_some(rebased)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(suffix: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("duto-settings-{}-{}", suffix, uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn default_settings_has_destination_dir() {
        let s = Settings::default();
        assert!(!s.destination_dir.is_empty());
    }

    #[test]
    fn ios_documents_path_follows_new_app_container() {
        let current = Path::new("/private/var/mobile/Containers/Data/Application/NEW/Documents");
        let old = "/private/var/mobile/Containers/Data/Application/OLD/Documents/Received";
        assert_eq!(
            rebase_ios_documents_path(old, current),
            Some(current.join("Received"))
        );
        assert_eq!(
            rebase_ios_documents_path(current.to_str().unwrap(), current),
            None
        );
    }

    #[test]
    fn ios_documents_path_does_not_rewrite_other_destinations() {
        let current = Path::new("/private/var/mobile/Containers/Data/Application/NEW/Documents");
        assert_eq!(rebase_ios_documents_path("/tmp/Shared", current), None);
        assert_eq!(
            rebase_ios_documents_path(
                "/private/var/mobile/Containers/Data/Application/OLD/Library",
                current
            ),
            None
        );
        assert_eq!(
            rebase_ios_documents_path(
                "/private/var/mobile/Containers/Data/Application/OLD/DocumentsBackup",
                current
            ),
            None
        );
        assert_eq!(
            rebase_ios_documents_path(
                "/private/var/mobile/Containers/Data/Application/OLD/Documents/../Library",
                current
            ),
            None
        );
    }

    #[test]
    fn save_and_load_roundtrip() {
        let dir = temp_dir("roundtrip");
        let settings = Settings {
            destination_dir: "/tmp/my-downloads".into(),
            display_name: Some("Djalma's phone".into()),
            theme: ThemeMode::Dark,
            peer_order: vec!["linux".into(), "mac".into()],
            run_in_background: false,
            language: Some("es".into()),
            notifications: false,
            usage_answered_version: 1,
            usage_accepted_version: 1,
            usage_last_sent_day: Some("2026-12-29".into()),
        };

        settings.save(&dir).unwrap();
        let loaded = Settings::load(&dir);
        assert_eq!(loaded.destination_dir, "/tmp/my-downloads");
        assert_eq!(loaded.display_name.as_deref(), Some("Djalma's phone"));
        assert_eq!(loaded.theme, ThemeMode::Dark);
        assert_eq!(loaded.peer_order, vec!["linux", "mac"]);
        assert!(!loaded.run_in_background);
        assert_eq!(loaded.language.as_deref(), Some("es"));
        assert!(!loaded.notifications);
        assert_eq!(loaded.usage_answered_version, 1);
        assert_eq!(loaded.usage_accepted_version, 1);
        assert_eq!(loaded.usage_last_sent_day.as_deref(), Some("2026-12-29"));
        assert_eq!(
            loaded.usage_sharing_for(USAGE_SHARING_VERSION),
            UsageSharing {
                ask: false,
                enabled: true
            }
        );

        let settings = Settings {
            notifications: true,
            run_in_background: true,
            language: None,
            ..settings
        };
        settings.save(&dir).unwrap();
        let loaded = Settings::load(&dir);
        assert!(loaded.run_in_background);
        assert_eq!(loaded.language, None);
        assert!(loaded.notifications);

        std::fs::remove_dir_all(&dir).ok();
    }

    fn named(display_name: &str) -> Settings {
        Settings {
            display_name: Some(display_name.into()),
            ..Settings::default()
        }
    }

    #[test]
    fn save_replaces_the_file_instead_of_writing_over_it() {
        let dir = temp_dir("replace");
        named("old").save(&dir).unwrap();
        // A second name for the old file shows whether its content was touched.
        let old = dir.join("old.json");
        std::fs::hard_link(dir.join(SETTINGS_FILE), &old).unwrap();
        let before = std::fs::read(&old).unwrap();

        named("new").save(&dir).unwrap();
        assert_eq!(std::fs::read(&old).unwrap(), before);
        assert_eq!(Settings::load(&dir).display_name.as_deref(), Some("new"));
        assert!(!dir.join("settings.json.tmp").exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn interrupted_save_keeps_the_old_file_and_does_not_block_the_next() {
        let dir = temp_dir("interrupted");
        named("old").save(&dir).unwrap();
        let unfinished = dir.join("settings.json.tmp");
        std::fs::write(&unfinished, "{\"destination_dir\": ".repeat(500)).unwrap();
        assert_eq!(Settings::load(&dir).display_name.as_deref(), Some("old"));

        named("new").save(&dir).unwrap();
        assert_eq!(Settings::load(&dir).display_name.as_deref(), Some("new"));
        assert!(!unfinished.exists());
        assert!(!dir.join("settings.json.bak").exists());

        // A folder in the way makes the save fail on every system.
        std::fs::create_dir(&unfinished).unwrap();
        assert!(named("lost").save(&dir).is_err());
        assert_eq!(Settings::load(&dir).display_name.as_deref(), Some("new"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn default_theme_is_system() {
        let s = Settings::default();
        assert_eq!(s.theme, ThemeMode::System);
    }

    #[test]
    fn load_old_settings_without_theme_defaults_to_system() {
        let dir = temp_dir("no-theme");
        std::fs::write(dir.join(SETTINGS_FILE), r#"{"destination_dir":"/tmp"}"#).unwrap();
        let loaded = Settings::load(&dir);
        assert!(loaded.display_name.is_none());
        assert_eq!(loaded.theme, ThemeMode::System);
        assert!(loaded.peer_order.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_missing_file_returns_defaults() {
        let dir = temp_dir("missing");
        let loaded = Settings::load(&dir);
        assert!(!loaded.destination_dir.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_corrupt_file_returns_defaults() {
        let dir = temp_dir("corrupt");
        std::fs::write(dir.join(SETTINGS_FILE), "not json!!!").unwrap();
        let loaded = Settings::load(&dir);
        assert!(!loaded.destination_dir.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_old_settings_keeps_values_and_adds_background_defaults() {
        let dir = temp_dir("no-background");
        std::fs::write(
            dir.join(SETTINGS_FILE),
            r#"{"destination_dir":"/tmp/kept","display_name":"Desk","theme":"dark","peer_order":["a","b"]}"#,
        )
        .unwrap();
        let loaded = Settings::load(&dir);
        assert_eq!(loaded.destination_dir, "/tmp/kept");
        assert_eq!(loaded.display_name.as_deref(), Some("Desk"));
        assert_eq!(loaded.theme, ThemeMode::Dark);
        assert_eq!(loaded.peer_order, vec!["a", "b"]);
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        assert!(loaded.run_in_background);
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        assert!(!loaded.run_in_background);
        assert_eq!(loaded.language, None);
        assert!(loaded.notifications);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_empty_file_returns_background_defaults() {
        let dir = temp_dir("empty");
        std::fs::write(dir.join(SETTINGS_FILE), "").unwrap();
        let loaded = Settings::load(&dir);
        assert_eq!(
            loaded.run_in_background,
            Settings::default().run_in_background
        );
        assert_eq!(loaded.language, None);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unreadable_file_is_copied_before_it_is_overwritten() {
        let dir = temp_dir("unreadable");
        let copy = dir.join("settings.json.bak");
        for content in [
            &b"{\"destination_dir\": \"/tmp/kept\", oops"[..],
            b"",
            b"\xff\xfe{}",
        ] {
            std::fs::write(dir.join(SETTINGS_FILE), content).unwrap();
            let loaded = Settings::load(&dir);
            assert_eq!(loaded.destination_dir, Settings::default().destination_dir);
            loaded.save(&dir).unwrap();
            assert_eq!(std::fs::read(&copy).unwrap(), content);
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn missing_or_valid_file_is_not_copied() {
        let dir = temp_dir("no-copy");
        let settings = Settings::load(&dir);
        settings.save(&dir).unwrap();
        Settings::load(&dir);
        assert!(!dir.join("settings.json.bak").exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn app_opens_when_the_unreadable_file_cannot_be_copied() {
        let dir = temp_dir("copy-fails");
        std::fs::write(dir.join(SETTINGS_FILE), "not json").unwrap();
        // A folder in the way makes the copy fail on every system.
        std::fs::create_dir(dir.join("settings.json.bak")).unwrap();
        let loaded = Settings::load(&dir);
        assert_eq!(loaded.destination_dir, Settings::default().destination_dir);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn usage_sharing_defaults_ask_and_not_enabled() {
        let settings = Settings::default();
        assert_eq!(
            settings.usage_sharing_for(USAGE_SHARING_VERSION),
            UsageSharing {
                ask: true,
                enabled: false
            }
        );
        assert_eq!(
            settings.usage_sharing_for(0),
            UsageSharing {
                ask: false,
                enabled: false
            }
        );
    }

    #[test]
    fn usage_sharing_answers_save_the_present_version() {
        let mut settings = Settings::default();
        settings.answer_usage_sharing(true, USAGE_SHARING_VERSION);
        assert_eq!(
            settings.usage_sharing_for(USAGE_SHARING_VERSION),
            UsageSharing {
                ask: false,
                enabled: true
            }
        );
        settings.answer_usage_sharing(false, USAGE_SHARING_VERSION);
        assert_eq!(
            settings.usage_sharing_for(USAGE_SHARING_VERSION),
            UsageSharing {
                ask: false,
                enabled: false
            }
        );
    }

    #[test]
    fn usage_sharing_asks_again_when_the_list_grows_and_keeps_the_old_acceptance() {
        let mut settings = Settings::default();
        settings.answer_usage_sharing(true, 1);
        assert_eq!(
            settings.usage_sharing_for(2),
            UsageSharing {
                ask: true,
                enabled: true
            }
        );
        assert_eq!(settings.usage_accepted_version, 1);
        assert_eq!(settings.usage_answered_version, 1);
    }

    #[test]
    fn load_old_settings_without_usage_versions_defaults_to_zero() {
        let dir = temp_dir("no-usage");
        std::fs::write(
            dir.join(SETTINGS_FILE),
            r#"{"destination_dir":"/tmp/kept","notifications":true}"#,
        )
        .unwrap();
        let loaded = Settings::load(&dir);
        assert_eq!(loaded.usage_answered_version, 0);
        assert_eq!(loaded.usage_accepted_version, 0);
        assert_eq!(
            loaded.usage_sharing_for(USAGE_SHARING_VERSION),
            UsageSharing {
                ask: true,
                enabled: false
            }
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_old_settings_without_last_sent_day_defaults_to_none() {
        let dir = temp_dir("no-last-sent");
        std::fs::write(
            dir.join(SETTINGS_FILE),
            r#"{"destination_dir":"/tmp/kept","notifications":true}"#,
        )
        .unwrap();
        let loaded = Settings::load(&dir);
        assert_eq!(loaded.usage_last_sent_day, None);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_unknown_language_keeps_the_other_values() {
        let dir = temp_dir("unknown-language");
        std::fs::write(
            dir.join(SETTINGS_FILE),
            r#"{"destination_dir":"/tmp/kept","run_in_background":false,"language":"fr"}"#,
        )
        .unwrap();
        let loaded = Settings::load(&dir);
        assert_eq!(loaded.destination_dir, "/tmp/kept");
        assert!(!loaded.run_in_background);
        assert_eq!(
            crate::native_text::native_text(loaded.language.as_deref()).open,
            "Open Dukto"
        );
        std::fs::remove_dir_all(&dir).ok();
    }
}
