//! What sets the app of the end-to-end tests apart from the one a person uses.
//!
//! The `e2e` feature adds this module, and it only compiles in debug builds.

use std::ffi::OsString;
use std::path::PathBuf;

#[cfg(not(debug_assertions))]
compile_error!("the e2e feature opens a debugging bridge, so it only works in debug builds");

/// The engine sets it for the app that it opens.
const BRIDGE_PORT: &str = "TAURI_MCP_BRIDGE_PORT";
const QUIC_PORT: &str = "DUKTO_E2E_QUIC_PORT";
const DATA_DIR: &str = "DUKTO_E2E_DATA_DIR";
const DESTINATION_DIR: &str = "DUKTO_E2E_DESTINATION_DIR";
const DISCOVERY: &str = "DUKTO_E2E_DISCOVERY";

/// Every value but `lan_discovery` is required, so that a test never falls
/// back to the port or the folders of the installed app.
#[derive(Debug, PartialEq, Eq)]
pub struct E2eOptions {
    pub bridge_port: u16,
    pub quic_port: u16,
    pub data_dir: PathBuf,
    pub destination_dir: PathBuf,
    /// Whether the app announces itself on the network and looks for devices.
    pub lan_discovery: bool,
}

impl E2eOptions {
    pub fn from_env() -> Result<Self, String> {
        Self::read(|name| std::env::var_os(name))
    }

    fn read(variable: impl Fn(&str) -> Option<OsString>) -> Result<Self, String> {
        let required = |name: &str| variable(name).ok_or_else(|| format!("{name} is not set"));
        let port = |name: &str| {
            required(name)?
                .to_str()
                .and_then(|port| port.parse().ok())
                .filter(|port| *port != 0)
                .ok_or_else(|| format!("{name} must be a port number"))
        };
        let directory = |name: &str| {
            let path = PathBuf::from(required(name)?);
            if path.is_absolute() {
                Ok(path)
            } else {
                Err(format!("{name} must be an absolute path"))
            }
        };
        let lan_discovery = match variable(DISCOVERY) {
            None => false,
            Some(value) if value == "off" => false,
            Some(value) if value == "lan" => true,
            Some(_) => return Err(format!("{DISCOVERY} must be off or lan")),
        };
        Ok(Self {
            bridge_port: port(BRIDGE_PORT)?,
            quic_port: port(QUIC_PORT)?,
            data_dir: directory(DATA_DIR)?,
            destination_dir: directory(DESTINATION_DIR)?,
            lan_discovery,
        })
    }

    /// Runs JavaScript for whoever connects, so it listens only on this machine.
    pub fn bridge(&self) -> tauri::plugin::TauriPlugin<tauri::Wry> {
        tauri_plugin_mcp_bridge::Builder::new()
            .bind_address("127.0.0.1")
            .base_port(self.bridge_port)
            .build()
    }
}

/// Lets a test open the window the way the tray menu does. The menu is part of
/// the desktop, so a test cannot reach it.
pub fn show_window_on_request(app: &tauri::App) {
    use tauri::Listener;

    let handle = app.handle().clone();
    app.listen("e2e:open-from-tray", move |_| {
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            crate::platform::desktop_lifecycle::show_main_window(&app);
        });
    });
}

/// Leaves a thin line of the window in the bottom right corner of the screen
/// and lets the pointer through it. macOS stops drawing a page that is hidden or
/// fully covered, and then its animations never end.
#[cfg(target_os = "macos")]
pub fn put_aside(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    // In points: monitors can have different scale factors.
    let corner = |monitor: &tauri::Monitor| {
        let scale = monitor.scale_factor();
        let position = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        (position.x + size.width, position.y + size.height)
    };
    let monitors = window.available_monitors()?;
    let rightmost = monitors
        .iter()
        .map(corner)
        .max_by(|a, b| a.0.total_cmp(&b.0));
    if let Some((right, bottom)) = rightmost {
        window.set_position(tauri::LogicalPosition::new(right - 1.0, bottom - 2.0))?;
    }
    window.set_ignore_cursor_events(true)?;
    window.set_visible_on_all_workspaces(true)?;
    window.set_always_on_top(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    const COMPLETE: [(&str, &str); 4] = [
        ("TAURI_MCP_BRIDGE_PORT", "9523"),
        ("DUKTO_E2E_QUIC_PORT", "42420"),
        ("DUKTO_E2E_DATA_DIR", "/run/data"),
        ("DUKTO_E2E_DESTINATION_DIR", "/run/received"),
    ];

    fn read(changes: &[(&str, Option<&str>)]) -> Result<E2eOptions, String> {
        E2eOptions::read(|name| {
            let changed = changes.iter().find(|(changed, _)| *changed == name);
            let complete = COMPLETE.iter().find(|(set, _)| *set == name);
            changed
                .map(|(_, value)| *value)
                .unwrap_or(complete.map(|(_, value)| *value))
                .map(OsString::from)
        })
    }

    #[cfg(unix)]
    #[test]
    fn a_run_uses_its_own_ports_and_folders_and_stays_off_the_network() {
        assert_eq!(
            read(&[]),
            Ok(E2eOptions {
                bridge_port: 9523,
                quic_port: 42420,
                data_dir: "/run/data".into(),
                destination_dir: "/run/received".into(),
                lan_discovery: false,
            })
        );
    }

    #[test]
    fn a_missing_value_never_falls_back_to_the_installed_app() {
        for (name, _) in COMPLETE {
            assert_eq!(read(&[(name, None)]), Err(format!("{name} is not set")));
        }
    }

    #[test]
    fn invalid_values_are_refused() {
        for (name, value) in [
            ("TAURI_MCP_BRIDGE_PORT", "0"),
            ("DUKTO_E2E_QUIC_PORT", "0"),
            ("DUKTO_E2E_QUIC_PORT", "65536"),
            ("DUKTO_E2E_DATA_DIR", "data"),
            ("DUKTO_E2E_DESTINATION_DIR", ""),
            ("DUKTO_E2E_DISCOVERY", ""),
            ("DUKTO_E2E_DISCOVERY", "on"),
        ] {
            let error = read(&[(name, Some(value))]).unwrap_err();
            assert!(error.starts_with(&format!("{name} must be ")), "{error}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_network_is_used_only_when_asked_for() {
        let lan = |value| read(&[("DUKTO_E2E_DISCOVERY", Some(value))]).map(|o| o.lan_discovery);
        assert_eq!(lan("lan"), Ok(true));
        assert_eq!(lan("off"), Ok(false));
    }
}
