pub mod internet;
#[cfg(feature = "desktop")]
pub mod updater;

use std::error::Error;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, State};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_shell::ShellExt;

use crate::crypto::noise::handshake_initiator;
use crate::discovery::mdns::DiscoveryHandle;
use crate::state::app_state::AppState;
use crate::state::device::DeviceIdentity;
use crate::state::settings::{Settings, UsageSharing};
use crate::transfer::quic::create_endpoint;
use crate::transfer::sender::{send_transfer_with_cancellation, CancellableSendCallbacks};
use crate::transfer::server::TransferServer;
use crate::transfer::silence::SilenceWatch;
use crate::usage::{classify_send_error, FailureReason, UsageRoute};

#[tauri::command]
pub fn get_device_info(state: State<'_, AppState>) -> DeviceIdentity {
    state.get_device()
}

#[tauri::command]
pub fn get_peers(state: State<'_, AppState>) -> Vec<crate::discovery::types::PeerInfo> {
    state
        .peers
        .iter()
        .map(|peer| peer.value().clone())
        .collect()
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.get_settings()
}

#[tauri::command]
pub fn set_destination_dir(state: State<'_, AppState>, path: String) -> Result<(), String> {
    tracing::debug!("Saving destination directory");
    state
        .update_settings(|s| {
            s.destination_dir = path;
        })
        .map_err(|e| e.to_string())?;
    tracing::debug!("Destination directory saved");
    Ok(())
}

/// The folder saved in Settings, which may have been moved or deleted since then.
fn existing_destination(state: &AppState) -> Result<String, String> {
    let destination_dir = state.get_settings().destination_dir;
    if !std::path::Path::new(&destination_dir).is_dir() {
        return Err("destination directory does not exist".to_owned());
    }
    Ok(destination_dir)
}

// The replacement is another plugin, with its own permissions on each system.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[allow(deprecated)]
#[tauri::command]
pub fn open_destination_directory(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    app_handle
        .shell()
        .open(existing_destination(&state)?, None)
        .map_err(|error| error.to_string())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn open_destination_directory(
    state: State<'_, AppState>,
    destination: State<'_, crate::platform::android_destination::AndroidDestination<tauri::Wry>>,
) -> Result<(), String> {
    destination
        .open_directory(existing_destination(&state)?)
        .await
}

#[cfg(target_os = "ios")]
#[tauri::command]
pub async fn open_destination_directory(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let folder = existing_destination(&state)?;
    crate::platform::ios_screens::open_folder(&app_handle, folder.as_ref()).await
}

/// Opens the notification settings of Dukto in the system.
#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn open_notification_settings(app_handle: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    return crate::platform::android_background::open_notification_settings(&app_handle).await;
    #[cfg(target_os = "ios")]
    return crate::platform::ios_screens::open_notification_settings(&app_handle).await;
}

/// Opens the page of Dukto in the settings of the system.
#[cfg(target_os = "ios")]
#[tauri::command]
pub async fn open_app_settings(app_handle: tauri::AppHandle) -> Result<(), String> {
    crate::platform::ios_screens::open_app_settings(&app_handle).await
}

/// Whether iOS keeps Dukto out of the local network. `local-network:denied` says when it changes.
#[cfg(target_os = "ios")]
#[tauri::command]
pub fn local_network_denied(state: State<'_, AppState>) -> bool {
    state
        .local_network_denied
        .load(std::sync::atomic::Ordering::Acquire)
}

#[derive(Clone, Serialize)]
pub struct DestinationSelectionEvent {
    path: Option<String>,
    error: Option<String>,
}

#[cfg(target_os = "android")]
#[derive(Clone, Serialize)]
pub struct SendFileSelectionEvent {
    files: Option<Vec<crate::platform::android_destination::AndroidSelectedFile>>,
    error: Option<String>,
}

#[tauri::command]
pub fn open_destination_picker(app_handle: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        let picker = app_handle
            .state::<crate::platform::android_destination::AndroidDestination<tauri::Wry>>()
            .inner()
            .clone();
        tauri::async_runtime::spawn(async move {
            tracing::debug!("Opening Android destination picker");
            let event = match picker.pick_directory().await {
                Ok(path) => {
                    tracing::debug!("Android destination picker returned");
                    DestinationSelectionEvent { path, error: None }
                }
                Err(error) => {
                    tracing::warn!(%error, "Android destination picker failed");
                    DestinationSelectionEvent {
                        path: None,
                        error: Some(error),
                    }
                }
            };
            if let Err(error) = app_handle.emit("destination:selected", event) {
                tracing::warn!(%error, "Could not emit Android destination selection");
            }
        });
        Ok(())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app_handle;
        Err("Native destination picker is only available on Android".into())
    }
}

#[tauri::command]
pub fn open_send_file_picker(
    app_handle: tauri::AppHandle,
    multiple: bool,
    media: bool,
    directory: bool,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        let picker = app_handle
            .state::<crate::platform::android_destination::AndroidDestination<tauri::Wry>>()
            .inner()
            .clone();
        tauri::async_runtime::spawn(async move {
            tracing::debug!(
                directory,
                media,
                multiple,
                "Opening Android send file picker"
            );
            let selection = if directory {
                picker.pick_send_directory().await
            } else {
                picker.pick_files(multiple, media).await
            };
            let event = match selection {
                Ok(files) => SendFileSelectionEvent { files, error: None },
                Err(error) => {
                    tracing::warn!(%error, "Android send file picker failed");
                    SendFileSelectionEvent {
                        files: None,
                        error: Some(error),
                    }
                }
            };
            if let Err(error) = app_handle.emit("files:selected", event) {
                tracing::warn!(%error, "Could not emit Android file selection");
            }
        });
        Ok(())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app_handle, directory, media, multiple);
        Err("Native send file picker is only available on Android".into())
    }
}

#[tauri::command]
pub async fn release_selected_files(
    app_handle: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        release_android_selected_files(&app_handle, &paths).await
    }

    #[cfg(target_os = "ios")]
    {
        let _ = app_handle;
        release_ios_selected_files(&paths).await
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = (app_handle, paths);
        Ok(())
    }
}

#[tauri::command]
pub async fn open_privacy_policy(app_handle: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;

        app_handle
            .state::<crate::platform::android_destination::AndroidDestination<tauri::Wry>>()
            .inner()
            .open_privacy_policy()
            .await
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app_handle;
        Err("Native privacy policy opener is only available on Android".into())
    }
}

/// A failed send keeps its selected files so the user can try again. The interface releases
/// them when the failed transfer is dismissed.
#[cfg(any(target_os = "android", target_os = "ios"))]
fn selection_is_finished(succeeded: bool, cancelled: bool) -> bool {
    succeeded || cancelled
}

#[cfg(target_os = "android")]
async fn release_android_selected_files<R: tauri::Runtime>(
    app_handle: &tauri::AppHandle<R>,
    paths: &[String],
) -> Result<(), String> {
    use tauri::Manager;

    app_handle
        .state::<crate::platform::android_destination::AndroidDestination<R>>()
        .inner()
        .release_files(paths)
        .await
}

#[cfg(target_os = "ios")]
async fn release_ios_selected_files(paths: &[String]) -> Result<(), String> {
    let root = ios_selected_files_root()?;
    let canonical_root = match tokio::fs::canonicalize(&root).await {
        Ok(root) => root,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };

    for path in paths {
        let selected = PathBuf::from(path);
        let canonical = match tokio::fs::canonicalize(&selected).await {
            Ok(path) => path,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.to_string()),
        };
        if !canonical.starts_with(&canonical_root) {
            return Err("Refusing to release a file outside the iOS selection cache".into());
        }
        let metadata = tokio::fs::symlink_metadata(&canonical)
            .await
            .map_err(|error| error.to_string())?;
        if metadata.is_dir() {
            tokio::fs::remove_dir_all(&canonical)
                .await
                .map_err(|error| error.to_string())?;
        } else {
            tokio::fs::remove_file(&canonical)
                .await
                .map_err(|error| error.to_string())?;
        }
        if let Some(parent) = canonical.parent() {
            let _ = tokio::fs::remove_dir(parent).await;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn set_display_name(
    state: State<'_, AppState>,
    discovery: State<'_, DiscoveryHandle>,
    display_name: String,
) -> Result<DeviceIdentity, String> {
    let device = state
        .update_display_name(&display_name)
        .map_err(|error| error.to_string())?;
    discovery
        .update_identity(&device)
        .map_err(|error| error.to_string())?;
    Ok(device)
}

#[tauri::command]
pub fn set_peer_order(state: State<'_, AppState>, order: Vec<String>) -> Result<(), String> {
    let mut seen = std::collections::HashSet::new();
    let order = order
        .into_iter()
        .filter(|id| !id.is_empty() && seen.insert(id.clone()))
        .collect();
    state
        .update_settings(|s| s.peer_order = order)
        .map_err(|e| e.to_string())
}

/// Save whether Dukto keeps receiving while it is not on screen, and apply it
/// at once. The option stays off when the background service cannot start.
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn set_run_in_background(
    app_handle: tauri::AppHandle,
    enabled: bool,
) -> Result<(), String> {
    crate::platform::android_background::set_run_in_background(&app_handle, enabled).await
}

/// Save whether closing the window keeps Dukto running, and apply it at once.
#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn set_run_in_background(app_handle: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(all(feature = "desktop", not(target_os = "ios")))]
    {
        crate::platform::desktop_lifecycle::set_run_in_background(&app_handle, enabled)
    }
    #[cfg(not(all(feature = "desktop", not(target_os = "ios"))))]
    {
        tauri::Manager::state::<AppState>(&app_handle).set_run_in_background(enabled)
    }
}

/// Whether closing the window keeps Dukto running: `on`, `off`, or
/// `trayUnavailable` when the saved option has no effect.
#[tauri::command]
pub async fn background_status(app_handle: tauri::AppHandle) -> Result<&'static str, String> {
    #[cfg(all(
        feature = "desktop",
        not(any(target_os = "ios", target_os = "android"))
    ))]
    {
        // Linux asks the desktop, which may take a moment.
        tauri::async_runtime::spawn_blocking(move || {
            crate::platform::desktop_lifecycle::background_status(&app_handle)
        })
        .await
        .map_err(|error| error.to_string())
    }
    #[cfg(not(all(
        feature = "desktop",
        not(any(target_os = "ios", target_os = "android"))
    )))]
    {
        let settings = tauri::Manager::state::<AppState>(&app_handle).get_settings();
        Ok(if settings.run_in_background {
            "on"
        } else {
            "off"
        })
    }
}

/// Give the system bars the theme of the page, which may not be the one of the
/// system.
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn set_system_bars_theme(app_handle: tauri::AppHandle, dark: bool) -> Result<(), String> {
    crate::platform::android_system_bars::set_theme(&app_handle, dark).await
}

/// Save the language of the native texts and update the fixed notification.
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn set_language(app_handle: tauri::AppHandle, language: String) -> Result<(), String> {
    crate::platform::android_background::set_language(&app_handle, language).await
}

/// Save the language of the native texts and update the ones on screen.
#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn set_language(app_handle: tauri::AppHandle, language: String) -> Result<(), String> {
    #[cfg(all(feature = "desktop", not(target_os = "ios")))]
    {
        crate::platform::desktop_lifecycle::set_language(&app_handle, language)
    }
    #[cfg(not(all(feature = "desktop", not(target_os = "ios"))))]
    {
        tauri::Manager::state::<AppState>(&app_handle).set_language(language)
    }
}

#[tauri::command]
pub fn set_notifications(state: State<'_, AppState>, enabled: bool) -> Result<(), String> {
    state
        .update_settings(|settings| settings.notifications = enabled)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_usage_sharing(state: State<'_, AppState>) -> UsageSharing {
    state.usage_sharing()
}

#[tauri::command]
pub fn set_usage_sharing(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<UsageSharing, String> {
    state.set_usage_sharing(enabled)
}

#[cfg(feature = "e2e")]
#[tauri::command]
pub fn e2e_reset_usage_sharing(state: State<'_, AppState>) {
    state.reset_usage_sharing_for_e2e();
}

/// `granted`, `denied`, or `prompt`.
#[tauri::command]
pub async fn notification_permission(app_handle: tauri::AppHandle) -> Result<String, String> {
    // Mobile systems answer on the main thread, so the wait happens elsewhere.
    tauri::async_runtime::spawn_blocking(move || crate::notifications::permission(&app_handle))
        .await
        .map_err(|error| error.to_string())?
}

/// Ask the system for permission and return the resulting state.
#[tauri::command]
pub async fn request_notification_permission(
    app_handle: tauri::AppHandle,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::notifications::request_permission(&app_handle)
    })
    .await
    .map_err(|error| error.to_string())?
}

type LanSetup = (
    quinn::Connection,
    quinn::SendStream,
    quinn::RecvStream,
    snow::TransportState,
);
type SendError = Box<dyn Error + Send + Sync>;

/// An error whose message the interface reads, with the typed cause kept
/// as its source so the usage totals can classify it by type.
struct MessageError {
    message: String,
    source: Option<SendError>,
}

impl std::fmt::Debug for MessageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MessageError")
            .field("message", &self.message)
            .finish_non_exhaustive()
    }
}

impl std::fmt::Display for MessageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl Error for MessageError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        self.source
            .as_deref()
            .map(|error| error as &(dyn Error + 'static))
    }
}

fn message_error(message: String, error: SendError) -> SendError {
    Box::new(MessageError {
        message,
        source: Some(error),
    })
}

fn message_only(message: impl Into<String>) -> SendError {
    Box::new(MessageError {
        message: message.into(),
        source: None,
    })
}

async fn connect_lan_candidate(
    endpoint: quinn::Endpoint,
    address: SocketAddr,
) -> Result<LanSetup, SendError> {
    let conn = endpoint
        .connect(address, "localhost")
        .map_err(|error| message_error(format!("Connect call failed: {error}"), Box::new(error)))?
        .await
        .map_err(|error| message_error(format!("Connection failed: {error}"), Box::new(error)))?;
    let (mut send, mut recv) = conn
        .open_bi()
        .await
        .map_err(|error| message_error(format!("Open bi failed: {error}"), Box::new(error)))?;
    let noise = handshake_initiator(&mut send, &mut recv)
        .await
        .map_err(|error| message_error(format!("Noise handshake failed: {error}"), error))?;
    Ok((conn, send, recv, noise))
}

async fn race_lan_candidates(
    endpoint: &quinn::Endpoint,
    candidates: &[SocketAddr],
) -> Result<(SocketAddr, LanSetup), SendError> {
    let mut attempts = futures_util::stream::FuturesUnordered::new();
    for &address in candidates {
        let endpoint = endpoint.clone();
        attempts.push(async move {
            let started = std::time::Instant::now();
            let result = tokio::time::timeout(
                std::time::Duration::from_secs(15),
                connect_lan_candidate(endpoint, address),
            )
            .await
            .map_err(|elapsed| {
                message_error("Connection setup timed out".to_owned(), Box::new(elapsed))
            })
            .and_then(|result| result);
            (address, started.elapsed(), result)
        });
    }

    let mut last_error = None;
    let mut best: Option<(
        SocketAddr,
        LanSetup,
        std::time::Duration,
        std::time::Duration,
    )> = None;
    let mut selection_deadline = None;
    loop {
        let next = match selection_deadline {
            Some(deadline) => tokio::time::timeout_at(deadline, attempts.next())
                .await
                .ok()
                .flatten(),
            None => attempts.next().await,
        };
        let Some((address, elapsed, result)) = next else {
            break;
        };
        match result {
            Ok(setup) => {
                let rtt = setup.0.stats().path.rtt;
                tracing::info!(%address, ?rtt, ?elapsed, "Authenticated peer route available");
                if best.is_none() {
                    // Let another active interface finish its handshake so we can
                    // choose the lower-latency route, without waiting for stale IPs.
                    selection_deadline =
                        Some(tokio::time::Instant::now() + std::time::Duration::from_millis(350));
                }
                let replace = best
                    .as_ref()
                    .map(|(_, _, best_rtt, best_elapsed)| {
                        (rtt, elapsed) < (*best_rtt, *best_elapsed)
                    })
                    .unwrap_or(true);
                if replace {
                    if let Some((_, old, _, _)) = best.replace((address, setup, rtt, elapsed)) {
                        old.0.close(0u32.into(), b"better peer route");
                    }
                } else {
                    setup.0.close(0u32.into(), b"better peer route");
                }
            }
            Err(error) => {
                tracing::warn!(%address, %error, "Peer route failed; trying other interfaces");
                last_error = Some(error);
            }
        }
    }
    if let Some((address, setup, _, _)) = best {
        return Ok((address, setup));
    }
    Err(last_error.unwrap_or_else(|| message_only("Peer has no usable IPv4 route")))
}

async fn connect_to_peer_candidates(
    endpoint: &quinn::Endpoint,
    candidates: &[SocketAddr],
) -> Result<(SocketAddr, LanSetup), SendError> {
    let (lan, usb): (Vec<_>, Vec<_>) = candidates
        .iter()
        .copied()
        .partition(|address| !matches!(address.ip(), IpAddr::V4(ip) if ip.is_link_local()));
    if !lan.is_empty() {
        match race_lan_candidates(endpoint, &lan).await {
            Ok(connected) => return Ok(connected),
            Err(error) if usb.is_empty() => return Err(error),
            Err(error) => tracing::warn!(%error, "LAN routes failed; trying USB link-local route"),
        }
    }
    race_lan_candidates(endpoint, &usb).await
}

/// Send files/folders to a peer by device_id.
/// The frontend passes peer_address and peer_port as fallback in case the peer
/// has already been removed from the backend's discovery map (mDNS TTL expired).
/// Returns the transfer_id so the frontend can track progress.
#[tauri::command]
pub async fn send_to_peer(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    device_id: String,
    paths: Vec<String>,
    peer_address: Option<String>,
    peer_port: Option<u16>,
) -> Result<String, String> {
    // Try backend state first, fall back to frontend-provided address
    let socket_addrs = if let Some(peer) = state.peers.get(&device_id) {
        if peer.protocol_version != crate::discovery::types::PROTOCOL_VERSION {
            state
                .usage
                .record_failed(FailureReason::IncompatibleVersion);
            return Err("Peer uses an incompatible protocol. Update both Dukto apps.".into());
        }
        let addresses = crate::discovery::types::ipv4_candidate_addresses(&peer.addresses);
        if addresses.is_empty() {
            state.usage.record_failed(FailureReason::DeviceUnavailable);
            return Err("Peer has no usable IPv4 address".into());
        }
        addresses
            .into_iter()
            .map(|address| SocketAddr::new(address, peer.port))
            .collect::<Vec<_>>()
    } else if let (Some(addr_str), Some(port)) = (&peer_address, peer_port) {
        let addr: std::net::IpAddr = match addr_str.parse() {
            Ok(addr) => addr,
            Err(e) => {
                state.usage.record_failed(FailureReason::DeviceUnavailable);
                return Err(format!("Invalid address: {}", e));
            }
        };
        vec![SocketAddr::new(addr, port)]
    } else {
        state.usage.record_failed(FailureReason::DeviceUnavailable);
        return Err(format!("Peer {} not found", device_id));
    };

    let sender = state.get_device();
    let transfer_id = uuid::Uuid::new_v4().to_string();
    let input_paths: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let selected_paths = paths.clone();
    let control = state
        .transfer_registry
        .register(transfer_id.clone())
        .await?;
    let registry = state.transfer_registry.clone();

    #[derive(Serialize)]
    struct SendStarted {
        transfer_id: String,
        peer_device_id: String,
    }
    let _ = app_handle.emit(
        "transfer:send-started",
        &SendStarted {
            transfer_id: transfer_id.clone(),
            peer_device_id: device_id.clone(),
        },
    );

    let tid = transfer_id.clone();
    let handle = app_handle.clone();
    let usage_in = state.usage.clone();
    let usage_out = state.usage.clone();

    tracing::info!(
        transfer_id = %transfer_id,
        peer = %device_id,
        candidate_count = socket_addrs.len(),
        items = paths.len(),
        "Initiating transfer to peer"
    );

    // Each outgoing transfer owns its endpoint and cancellation control.
    tauri::async_runtime::spawn(async move {
        let result = async {
            let endpoint = create_endpoint("0.0.0.0:0".parse().unwrap())
                .map_err(|e| message_only(format!("Endpoint creation failed: {}", e)))?;
            let setup = tokio::select! {
                biased;
                _ = control.cancelled() => Err(message_only("Transfer cancelled")),
                result = async {
                    let (selected_addr, (conn, send, recv, noise)) =
                        connect_to_peer_candidates(&endpoint, &socket_addrs).await?;
                    usage_in.record_route(UsageRoute::Local);
                    if !control.attach_connection(conn.clone()).await {
                        return Err(message_only("Transfer cancelled"));
                    }
                    tracing::info!(transfer_id = %tid, addr = %selected_addr, "Noise handshake done, sending files");
                    let silence = SilenceWatch::start(&handle, &tid, move || {
                        conn.stats().udp_rx.datagrams
                    });
                    Ok::<_, SendError>((send, recv, noise, silence))
                } => result,
            };
            let result = match setup {
                Ok((mut send, mut recv, mut noise, _silence)) => {
                    let handle_progress = handle.clone();
                    let handle_accepted = handle.clone();
                    let tid_accepted = tid.clone();
                    send_transfer_with_cancellation(
                        &mut send,
                        &mut recv,
                        &mut noise,
                        &input_paths,
                        &tid,
                        &sender,
                        CancellableSendCallbacks {
                            cancelled: control.cancelled(),
                            on_progress:
                                move |progress: &crate::protocol::types::TransferProgress| {
                                    let _ = handle_progress.emit("transfer:progress", progress);
                                },
                            on_accepted: move || {
                                #[derive(Serialize)]
                                struct SendAccepted {
                                    transfer_id: String,
                                }
                                let _ = handle_accepted.emit(
                                    "transfer:send-accepted",
                                    &SendAccepted {
                                        transfer_id: tid_accepted,
                                    },
                                );
                            },
                        },
                    )
                    .await
                    .map_err(|e| {
                        tracing::error!(transfer_id = %tid, error = ?e, "Transfer protocol failed");
                        message_error(format!("Transfer failed: {}", e), e)
                    })
                }
                Err(error) => Err(error),
            };
            if control.is_cancelled() {
                endpoint.close(
                    crate::protocol::types::TRANSFER_CANCEL_CLOSE_CODE.into(),
                    crate::protocol::types::TRANSFER_CANCEL_CLOSE_REASON,
                );
            } else {
                endpoint.close(0u32.into(), b"transfer finished");
            }
            let _ =
                tokio::time::timeout(std::time::Duration::from_secs(5), endpoint.wait_idle()).await;
            result
        }
        .await;
        // Count before the cancelled early return below, which skips emitting.
        match &result {
            Ok(_) => usage_out.record_completed(),
            Err(error) => {
                if let Some(outcome) = classify_send_error(error.as_ref(), control.is_cancelled()) {
                    usage_out.record_outcome(outcome);
                }
            }
        }
        registry.remove(&tid, &control).await;
        control.close_connection().await;

        #[cfg(any(target_os = "android", target_os = "ios"))]
        if selection_is_finished(result.is_ok(), control.is_cancelled()) {
            #[cfg(target_os = "android")]
            if let Err(error) = release_android_selected_files(&handle, &selected_paths).await {
                tracing::warn!(%error, transfer_id = %tid, "Could not release selected Android files");
            }
            #[cfg(target_os = "ios")]
            if let Err(error) = release_ios_selected_files(&selected_paths).await {
                tracing::warn!(%error, transfer_id = %tid, "Could not release selected iOS files");
            }
        }

        if control.is_cancelled() {
            tracing::info!(transfer_id = %tid, "Transfer cancelled");
            return;
        }

        match result {
            Ok(bytes) => {
                tracing::info!(transfer_id = %tid, bytes = bytes, "Transfer sent successfully");
                #[derive(Serialize)]
                struct SendComplete {
                    transfer_id: String,
                    bytes_sent: u64,
                }
                let _ = handle.emit(
                    "transfer:send-complete",
                    &SendComplete {
                        transfer_id: tid,
                        bytes_sent: bytes,
                    },
                );
            }
            Err(e) => {
                tracing::error!(transfer_id = %tid, error = %e, "Transfer send failed");
                #[derive(Serialize)]
                struct SendError {
                    transfer_id: String,
                    error: String,
                }
                let _ = handle.emit(
                    "transfer:send-error",
                    &SendError {
                        transfer_id: tid,
                        error: e.to_string(),
                    },
                );
            }
        }
    });

    Ok(transfer_id)
}

/// Cancel exactly one active incoming or outgoing transfer.
#[tauri::command]
pub async fn cancel_transfer(
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
    transfer_id: String,
) -> Result<(), String> {
    if !state.transfer_registry.cancel(&transfer_id).await {
        return Err(format!("Transfer {transfer_id} is not active"));
    }
    let _ = app_handle.emit("transfer:cancelled", &transfer_id);
    Ok(())
}

/// Respond to an incoming transfer request (accept or reject). Returns `false`
/// when the request was already answered or has ended.
#[tauri::command]
#[cfg_attr(not(target_os = "android"), allow(unused_variables))]
pub async fn respond_transfer(
    app_handle: tauri::AppHandle,
    server: State<'_, Arc<TransferServer>>,
    transfer_id: String,
    accepted: bool,
) -> Result<bool, String> {
    // Without storage access the request stays pending, so the user can still accept or reject it.
    #[cfg(target_os = "android")]
    if accepted {
        use tauri::Manager;

        app_handle
            .state::<crate::platform::android_destination::AndroidDestination<tauri::Wry>>()
            .ensure_storage_access()
            .await?;
    }
    Ok(server.respond(&transfer_id, accepted).await)
}

/// Metadata about a file or directory, returned to the frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileMetadataInfo {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub is_dir: bool,
}

/// Resolve metadata for a list of file/directory paths.
/// Used by the frontend after drag-and-drop or file picker selection.
#[tauri::command]
pub async fn resolve_file_metadata(paths: Vec<String>) -> Result<Vec<FileMetadataInfo>, String> {
    let mut results = Vec::with_capacity(paths.len());

    for path_str in &paths {
        let selected_path = selected_file_path(path_str)?;
        #[cfg(target_os = "ios")]
        let path = stage_ios_selected_file(&selected_path).await?;
        #[cfg(not(target_os = "ios"))]
        let path = selected_path;

        let metadata = tokio::fs::metadata(&path)
            .await
            .map_err(|error| format!("Selected item metadata could not be read: {error}"))?;

        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("unknown")
            .to_string();

        let size = if metadata.is_dir() {
            dir_size(&path).await.unwrap_or(0)
        } else {
            metadata.len()
        };

        results.push(FileMetadataInfo {
            name,
            path: path.to_string_lossy().to_string(),
            size,
            is_dir: metadata.is_dir(),
        });
    }

    Ok(results)
}

fn selected_file_path(value: &str) -> Result<PathBuf, String> {
    if value.starts_with("file:") {
        return tauri::Url::parse(value)
            .map_err(|error| format!("Invalid file URL: {error}"))?
            .to_file_path()
            .map_err(|_| "The selected file URL is not a local path".to_string());
    }
    Ok(PathBuf::from(value))
}

#[cfg(target_os = "ios")]
fn ios_selected_files_root() -> Result<PathBuf, String> {
    dirs::cache_dir()
        .map(|directory| directory.join("dukto-selected-files"))
        .ok_or_else(|| "The iOS cache directory is unavailable".to_string())
}

/// Drop copies left by a previous run, such as a failed send that was never dismissed.
#[cfg(target_os = "ios")]
pub fn clear_ios_selected_files() {
    let Ok(root) = ios_selected_files_root() else {
        return;
    };
    if let Err(error) = std::fs::remove_dir_all(root) {
        if error.kind() != std::io::ErrorKind::NotFound {
            tracing::warn!(%error, "Could not clear selected iOS files");
        }
    }
}

#[cfg(target_os = "ios")]
async fn stage_ios_selected_file(source: &std::path::Path) -> Result<PathBuf, String> {
    let metadata = tokio::fs::symlink_metadata(source)
        .await
        .map_err(|error| format!("Selected iOS item could not be read: {error}"))?;
    if !metadata.is_file() {
        return Err("The selected iOS item is not a regular file".into());
    }

    let directory = ios_selected_files_root()?.join(uuid::Uuid::new_v4().to_string());
    tokio::fs::create_dir_all(&directory)
        .await
        .map_err(|error| error.to_string())?;
    let name = source
        .file_name()
        .and_then(|name| name.to_str())
        .map(crate::transfer::fs::sanitize_name)
        .unwrap_or_else(|| "document".into());
    let destination = directory.join(name);

    if tokio::fs::rename(source, &destination).await.is_err() {
        tokio::fs::copy(source, &destination)
            .await
            .map_err(|error| format!("Could not preserve the selected iOS file: {error}"))?;
        let _ = tokio::fs::remove_file(source).await;
    }
    // The photo picker puts each copy in a folder of its own, which is empty now.
    if let Some(folder) = source.parent().filter(|folder| {
        folder
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| uuid::Uuid::parse_str(name).is_ok())
    }) {
        let _ = tokio::fs::remove_dir(folder).await;
    }
    Ok(destination)
}

/// Compute total size of a directory recursively.
async fn dir_size(path: &std::path::Path) -> Result<u64, std::io::Error> {
    let mut total: u64 = 0;
    let mut stack = vec![path.to_path_buf()];

    while let Some(dir) = stack.pop() {
        let mut entries = tokio::fs::read_dir(&dir).await?;
        while let Some(entry) = entries.next_entry().await? {
            let meta = entry.metadata().await?;
            if meta.is_file() {
                total += meta.len();
            } else if meta.is_dir() {
                stack.push(entry.path());
            }
        }
    }

    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::noise::handshake_responder;

    fn temp_dir(suffix: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("duto-cmd-test-{}-{}", suffix, uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn only_a_saved_folder_that_still_exists_is_opened() {
        let data_dir = temp_dir("open-destination");
        let folder = data_dir.join("Received files");
        std::fs::create_dir(&folder).unwrap();
        let path = folder.to_string_lossy().into_owned();
        let device = DeviceIdentity {
            device_id: "id".into(),
            display_name: "Phone".into(),
            hostname: "phone".into(),
            platform: "android".into(),
        };
        let state = AppState::new(device, data_dir.clone());
        state
            .update_settings(|settings| settings.destination_dir = path.clone())
            .unwrap();
        assert_eq!(existing_destination(&state), Ok(path));

        std::fs::remove_dir(&folder).unwrap();
        let missing = existing_destination(&state);
        // A file in its place is not a folder to open.
        std::fs::write(&folder, "").unwrap();
        let file = existing_destination(&state);
        std::fs::remove_dir_all(&data_dir).unwrap();
        for answer in [missing, file] {
            assert_eq!(
                answer,
                Err("destination directory does not exist".to_owned())
            );
        }
    }

    #[tokio::test]
    async fn multihomed_peer_uses_working_address_without_waiting_for_stale_route() {
        let server = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
        let healthy = server.local_addr().unwrap();
        let stale = SocketAddr::new("127.0.0.2".parse().unwrap(), healthy.port());
        let client = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();

        let server_task = tokio::spawn(async move {
            let connection = server.accept().await.unwrap().await.unwrap();
            let (mut send, mut recv) = connection.accept_bi().await.unwrap();
            handshake_responder(&mut send, &mut recv).await.unwrap();
            connection.closed().await;
        });

        let (selected, (connection, _, _, _)) = tokio::time::timeout(
            std::time::Duration::from_secs(3),
            connect_to_peer_candidates(&client, &[stale, healthy]),
        )
        .await
        .expect("the live route should win before the stale route times out")
        .unwrap();
        assert_eq!(selected, healthy);
        connection.close(0u32.into(), b"test complete");
        server_task.await.unwrap();
    }

    #[tokio::test]
    async fn resolve_metadata_for_file() {
        let dir = temp_dir("meta-file");
        let file = dir.join("test.txt");
        tokio::fs::write(&file, "hello world").await.unwrap();

        let result = resolve_file_metadata(vec![file.to_string_lossy().to_string()])
            .await
            .unwrap();

        assert_eq!(result.len(), 1);
        assert_eq!(result[0].name, "test.txt");
        assert_eq!(result[0].size, 11);
        assert!(!result[0].is_dir);

        tokio::fs::remove_dir_all(&dir).await.ok();
    }

    #[tokio::test]
    async fn resolve_metadata_for_directory() {
        let dir = temp_dir("meta-dir");
        let sub = dir.join("folder");
        tokio::fs::create_dir_all(&sub).await.unwrap();
        tokio::fs::write(sub.join("a.txt"), "aaa").await.unwrap();
        tokio::fs::write(sub.join("b.txt"), "bbbbbb").await.unwrap();

        let result = resolve_file_metadata(vec![sub.to_string_lossy().to_string()])
            .await
            .unwrap();

        assert_eq!(result.len(), 1);
        assert_eq!(result[0].name, "folder");
        assert_eq!(result[0].size, 9); // 3 + 6
        assert!(result[0].is_dir);

        tokio::fs::remove_dir_all(&dir).await.ok();
    }

    #[tokio::test]
    async fn resolve_metadata_mixed() {
        let dir = temp_dir("meta-mixed");
        let file = dir.join("single.txt");
        let folder = dir.join("myfolder");
        tokio::fs::write(&file, "data").await.unwrap();
        tokio::fs::create_dir_all(&folder).await.unwrap();
        tokio::fs::write(folder.join("inner.txt"), "inner")
            .await
            .unwrap();

        let result = resolve_file_metadata(vec![
            file.to_string_lossy().to_string(),
            folder.to_string_lossy().to_string(),
        ])
        .await
        .unwrap();

        assert_eq!(result.len(), 2);
        assert_eq!(result[0].name, "single.txt");
        assert!(!result[0].is_dir);
        assert_eq!(result[1].name, "myfolder");
        assert!(result[1].is_dir);

        tokio::fs::remove_dir_all(&dir).await.ok();
    }

    #[tokio::test]
    async fn resolve_metadata_nonexistent_fails() {
        let sentinel = "private-filename-sentinel";
        let result = resolve_file_metadata(vec![format!("/tmp/{sentinel}")])
            .await
            .unwrap_err();
        assert!(!result.contains(sentinel));
        assert!(result.starts_with("Selected item metadata could not be read:"));
    }

    #[test]
    fn file_picker_urls_are_normalized_to_local_paths() {
        #[cfg(windows)]
        let (url, expected) = (
            "file:///C:/Users/Public/My%20Document.pdf",
            PathBuf::from(r"C:\Users\Public\My Document.pdf"),
        );
        #[cfg(not(windows))]
        let (url, expected) = (
            "file:///tmp/My%20Document.pdf",
            PathBuf::from("/tmp/My Document.pdf"),
        );

        let path = selected_file_path(url).unwrap();
        assert_eq!(path, expected);
    }

    #[test]
    fn ordinary_paths_are_preserved() {
        let path = selected_file_path("/tmp/document.pdf").unwrap();
        assert_eq!(path, PathBuf::from("/tmp/document.pdf"));
    }
}
