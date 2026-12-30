#[cfg(feature = "app-common")]
pub mod commands;
pub mod crypto;
pub mod discovery;
#[cfg(feature = "e2e")]
mod e2e_support;
pub mod internet;
pub mod native_text;
#[cfg(feature = "app-common")]
pub mod notifications;
pub mod platform;
pub mod protocol;
pub mod state;
pub mod transfer;
#[cfg(feature = "app-common")]
pub mod usage;

#[cfg(feature = "app-common")]
mod app_runner {
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    use tauri::{Emitter, Manager};

    use crate::commands;
    use crate::discovery::mdns::{DiscoveryEvent, DiscoveryHandle, MdnsDiscovery};
    use crate::state::app_state::AppState;
    use crate::state::device::DeviceIdentity;
    use crate::transfer::server::TransferServer;

    #[cfg(not(feature = "e2e"))]
    const QUIC_PORT: u16 = 4242;
    const REMOTE_SESSION_SWEEP_INTERVAL: Duration = Duration::from_secs(30);

    #[cfg_attr(
        any(target_os = "android", target_os = "ios"),
        tauri::mobile_entry_point
    )]
    pub fn run() {
        let log_filter = tracing_subscriber::EnvFilter::try_from_default_env()
            .unwrap_or_else(|_| "dukto_lib=debug,mdns_sd=info".into());
        #[cfg(all(target_os = "ios", debug_assertions))]
        tracing_subscriber::fmt()
            .with_env_filter(log_filter)
            .with_writer(std::io::stdout)
            .init();
        #[cfg(not(all(target_os = "ios", debug_assertions)))]
        tracing_subscriber::fmt().with_env_filter(log_filter).init();

        let _ = rustls::crypto::ring::default_provider().install_default();

        #[cfg(feature = "e2e")]
        let e2e = crate::e2e_support::E2eOptions::from_env()
            .unwrap_or_else(|error| panic!("the e2e app cannot start: {error}"));

        let builder = tauri::Builder::default();

        // Must come before every other plugin, so that a second launch hands
        // over to the running app before anything else starts.
        #[cfg(all(feature = "desktop", any(target_os = "windows", target_os = "linux")))]
        let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            crate::platform::desktop_lifecycle::show_main_window(app);
        }));

        #[allow(unused_mut)]
        let mut builder = builder
            .plugin(tauri_plugin_deep_link::init())
            .plugin(tauri_plugin_dialog::init())
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_os::init())
            .plugin(tauri_plugin_shell::init())
            .plugin(tauri_plugin_process::init());

        #[cfg(feature = "e2e")]
        {
            builder = builder.plugin(e2e.bridge());
            // macOS activates every app it opens. A test run must not take the
            // keyboard from whoever is using the computer.
            #[cfg(target_os = "macos")]
            {
                builder = builder.activate_ignoring_other_apps(false);
            }
        }

        #[cfg(target_os = "android")]
        {
            builder = builder
                .plugin(crate::platform::android_destination::init())
                .plugin(crate::platform::android_background::init())
                .plugin(crate::platform::android_system_bars::init());
        }

        #[cfg(all(
            feature = "desktop",
            not(any(target_os = "ios", target_os = "android"))
        ))]
        {
            builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
        }

        #[cfg(feature = "desktop")]
        let builder = builder.invoke_handler(tauri::generate_handler![
            commands::get_device_info,
            commands::get_peers,
            commands::get_settings,
            commands::set_destination_dir,
            commands::open_destination_directory,
            commands::open_destination_picker,
            commands::open_send_file_picker,
            commands::release_selected_files,
            commands::open_privacy_policy,
            commands::set_display_name,
            commands::set_peer_order,
            commands::set_run_in_background,
            commands::background_status,
            commands::set_language,
            #[cfg(target_os = "android")]
            commands::set_system_bars_theme,
            commands::set_notifications,
            commands::get_usage_sharing,
            commands::set_usage_sharing,
            #[cfg(feature = "e2e")]
            commands::e2e_reset_usage_sharing,
            commands::notification_permission,
            commands::request_notification_permission,
            #[cfg(any(target_os = "android", target_os = "ios"))]
            commands::open_notification_settings,
            #[cfg(target_os = "ios")]
            commands::open_app_settings,
            #[cfg(target_os = "ios")]
            commands::local_network_denied,
            commands::resolve_file_metadata,
            commands::send_to_peer,
            commands::cancel_transfer,
            commands::respond_transfer,
            commands::internet::create_internet_invite,
            commands::internet::get_internet_invitation_link,
            commands::internet::import_internet_invite,
            commands::internet::send_to_internet_session,
            commands::internet::cancel_internet_invite,
            commands::internet::disconnect_internet_session,
            commands::updater::download_app_update,
            commands::updater::install_app_update,
        ]);

        #[cfg(not(feature = "desktop"))]
        let builder = builder.invoke_handler(tauri::generate_handler![
            commands::get_device_info,
            commands::get_peers,
            commands::get_settings,
            commands::set_destination_dir,
            commands::open_destination_directory,
            commands::open_destination_picker,
            commands::open_send_file_picker,
            commands::release_selected_files,
            commands::open_privacy_policy,
            commands::set_display_name,
            commands::set_peer_order,
            commands::set_run_in_background,
            commands::set_language,
            #[cfg(target_os = "android")]
            commands::set_system_bars_theme,
            commands::set_notifications,
            commands::get_usage_sharing,
            commands::set_usage_sharing,
            #[cfg(feature = "e2e")]
            commands::e2e_reset_usage_sharing,
            commands::notification_permission,
            commands::request_notification_permission,
            #[cfg(any(target_os = "android", target_os = "ios"))]
            commands::open_notification_settings,
            #[cfg(target_os = "ios")]
            commands::open_app_settings,
            #[cfg(target_os = "ios")]
            commands::local_network_denied,
            commands::resolve_file_metadata,
            commands::send_to_peer,
            commands::cancel_transfer,
            commands::respond_transfer,
            commands::internet::create_internet_invite,
            commands::internet::get_internet_invitation_link,
            commands::internet::import_internet_invite,
            commands::internet::send_to_internet_session,
            commands::internet::cancel_internet_invite,
            commands::internet::disconnect_internet_session,
        ]);

        #[allow(unused_mut)]
        let mut app = builder
            .setup(move |app| {
                #[cfg(all(feature = "e2e", target_os = "macos"))]
                if let Some(window) = app.get_webview_window("main") {
                    crate::e2e_support::put_aside(&window)?;
                }
                #[cfg(feature = "e2e")]
                crate::e2e_support::show_window_on_request(app);
                #[cfg(target_os = "windows")]
                if let Some(window) = app.get_webview_window("main") {
                    window.set_decorations(false)?;
                }
                #[cfg(target_os = "ios")]
                crate::platform::ios_power::set_idle_timer_disabled(app.handle(), true)?;
                #[cfg(target_os = "ios")]
                crate::commands::clear_ios_selected_files();
                tracing::info!("Dukto v{} starting", env!("CARGO_PKG_VERSION"));

                #[cfg(not(feature = "e2e"))]
                let data_dir = app
                    .path()
                    .app_data_dir()
                    .expect("failed to get app data dir");
                #[cfg(feature = "e2e")]
                let data_dir = e2e.data_dir;
                let device = DeviceIdentity::load_or_create(&data_dir)
                    .expect("failed to load or create device identity");
                #[cfg(target_os = "ios")]
                if let Err(error) = crate::platform::ios_backup::exclude_from_backup(&data_dir) {
                    tracing::warn!(%error, "Could not keep the data folder out of the backup");
                }

                let app_state = AppState::new(device, data_dir);
                #[cfg(feature = "e2e")]
                app_state.update_settings(|settings| {
                    settings.destination_dir = e2e.destination_dir.to_string_lossy().into_owned();
                    // The end-to-end build starts with the question answered, so
                    // the existing tests do not have to answer it first.
                    settings.usage_answered_version = crate::state::settings::USAGE_SHARING_VERSION;
                    settings.usage_accepted_version = 0;
                })?;
                let remote_sessions = app_state.remote_sessions.clone();
                let device = app_state.get_device();
                tracing::info!(
                    device_id = %device.device_id,
                    display_name = %device.display_name,
                    hostname = %device.hostname,
                    platform = %device.platform,
                    "Device identity loaded"
                );
                app.manage(app_state);

                // The daily usage report runs in the background, only in
                // a published release build, and never blocks startup.
                crate::usage::send::start(app.handle().clone());

                #[cfg(all(
                    feature = "desktop",
                    not(any(target_os = "ios", target_os = "android"))
                ))]
                crate::platform::desktop_lifecycle::init(app.handle());

                let remote_session_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let mut interval = tokio::time::interval(REMOTE_SESSION_SWEEP_INTERVAL);
                    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                    loop {
                        interval.tick().await;
                        let Ok(elapsed) = SystemTime::now().duration_since(UNIX_EPOCH) else {
                            continue;
                        };
                        for expired in remote_sessions.expire(elapsed.as_secs()) {
                            let _ = remote_session_handle.emit("internet:session-updated", expired);
                        }
                    }
                });

                // Start QUIC listener for incoming transfers with fallback port
                let transfer_registry = app.state::<AppState>().transfer_registry.clone();
                #[cfg(not(feature = "e2e"))]
                let quic_port = QUIC_PORT;
                #[cfg(feature = "e2e")]
                let quic_port = e2e.quic_port;
                let (transfer_server, bound_port) =
                    TransferServer::start(app.handle().clone(), quic_port, transfer_registry)
                        .expect("failed to start QUIC transfer server");
                app.manage(transfer_server);

                #[cfg(feature = "e2e")]
                {
                    // On another port, a test would send to whoever has this one.
                    if bound_port != quic_port {
                        return Err(format!("UDP port {quic_port} is already in use").into());
                    }
                    if !e2e.lan_discovery {
                        app.manage(DiscoveryHandle::off());
                        return Ok(());
                    }
                }

                // Start mDNS discovery with actual bound port
                let (mdns_discovery, mut event_rx) = MdnsDiscovery::new(&device, bound_port)
                    .expect("failed to start mDNS discovery");

                #[cfg(target_os = "ios")]
                let browsing = {
                    let app = app.handle().clone();
                    mdns_discovery
                        .start_browsing(move || crate::platform::ios_app_state::is_active(&app))
                };
                #[cfg(not(target_os = "ios"))]
                let browsing = mdns_discovery.start_browsing();
                browsing.expect("failed to start mDNS browsing");

                // Forward discovery events to frontend AND update AppState
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        match event_rx.recv().await {
                            Ok(DiscoveryEvent::PeerFound(peer)) => {
                                tracing::info!(device_id = %peer.device_id, "Peer found");
                                handle.state::<AppState>().upsert_peer(peer.clone());
                                let _ = handle.emit("peer:found", &peer);
                            }
                            Ok(DiscoveryEvent::PeerRemoved(fullname)) => {
                                tracing::info!(fullname = %fullname, "Peer removed");
                                handle
                                    .state::<AppState>()
                                    .remove_peer_by_fullname(&fullname);
                                let _ = handle.emit("peer:removed", &fullname);
                            }
                            #[cfg(target_os = "ios")]
                            Ok(DiscoveryEvent::LocalNetworkDenied(denied)) => {
                                handle
                                    .state::<AppState>()
                                    .local_network_denied
                                    .store(denied, std::sync::atomic::Ordering::Release);
                                let _ = handle.emit("local-network:denied", denied);
                            }
                            Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                                tracing::warn!("Discovery events lagged by {}", n);
                            }
                            Err(tokio::sync::broadcast::error::RecvError::Closed) => {
                                tracing::info!("Discovery event channel closed");
                                break;
                            }
                        }
                    }
                });

                // Store discovery handle — DiscoveryHandle unregisters the
                // mDNS service on drop, preventing name collisions on restart.
                app.manage(DiscoveryHandle::new(mdns_discovery));

                Ok(())
            })
            .build(tauri::generate_context!())
            .expect("error while building Dukto");
        #[cfg(all(feature = "e2e", target_os = "macos"))]
        app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
        app.run(|app, event| {
            crate::notifications::handle_run_event(&event);
            #[cfg(target_os = "android")]
            crate::platform::android_background::handle_run_event(app, &event);
            #[cfg(all(
                feature = "desktop",
                not(any(target_os = "ios", target_os = "android"))
            ))]
            crate::platform::desktop_lifecycle::handle_run_event(app, &event);
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<DiscoveryHandle>().shutdown();
                #[cfg(target_os = "ios")]
                let _ = crate::platform::ios_power::set_idle_timer_disabled(app, false);
            }
        });
    }
}

#[cfg(feature = "app-common")]
pub use app_runner::run;
