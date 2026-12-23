use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, watch, Mutex};

use crate::crypto::noise::{
    handshake_responder, is_remote_transfer_cancellation, RemoteTransferCancelled,
};
use crate::internet::channel::IrohAuthenticatedChannel;
use crate::internet::session::EstablishedInternetSession;
use crate::notifications::{notify, NotificationKind};
use crate::state::app_state::AppState;
use crate::state::device::DeviceIdentity;
use crate::transfer::cancellation::TransferRegistry;
use crate::transfer::channel::{
    AuthenticatedChannel, ChannelCloseReason, TransferReceiveStream, TransferSendStream,
};
use crate::transfer::quic::create_endpoint;
use crate::transfer::receiver::{is_transfer_rejected, receive_transfer_with_cancellation};

/// Event emitted to the frontend when an incoming transfer request arrives.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IncomingTransferRequest {
    pub transfer_id: String,
    pub sender_device_id: String,
    pub sender: Option<DeviceIdentity>,
    pub item_count: u32,
    pub total_size: u64,
}

/// Accept/reject decision channel per transfer.
type AcceptDecision = bool;
type TransferStartedHook = Box<dyn FnOnce() -> bool + Send>;

struct AuthenticatedIncoming {
    connection: IncomingConnection,
    on_transfer_started: Option<TransferStartedHook>,
}

/// Active pending incoming transfer.
struct PendingIncoming {
    tx: mpsc::Sender<AcceptDecision>,
}

#[derive(Serialize)]
struct IncomingTransferError {
    transfer_id: String,
    error: String,
}

#[derive(Clone)]
enum IncomingConnection {
    Lan(quinn::Connection),
    Internet(IrohAuthenticatedChannel),
}

impl IncomingConnection {
    fn is_internet(&self) -> bool {
        matches!(self, Self::Internet(_))
    }

    async fn attach(&self, control: &crate::transfer::cancellation::TransferCancellation) -> bool {
        match self {
            Self::Lan(connection) => control.attach_connection(connection.clone()).await,
            Self::Internet(_) => !control.is_cancelled(),
        }
    }

    async fn closed(&self) -> bool {
        match self {
            Self::Lan(connection) => {
                let reason = connection.closed().await;
                is_remote_transfer_cancellation(&reason)
            }
            Self::Internet(channel) => {
                channel.closed().await;
                false
            }
        }
    }

    fn close(&self, reason: ChannelCloseReason) {
        match self {
            Self::Lan(connection) => connection.close(reason.code().into(), reason.reason()),
            Self::Internet(channel) => channel.close(reason),
        }
    }
}

/// Desktop adapter for the same receiving pipeline used by the CLI.
async fn handle_incoming(
    app_handle: AppHandle,
    pending: Arc<Mutex<std::collections::HashMap<String, PendingIncoming>>>,
    registry: Arc<TransferRegistry>,
    incoming: quinn::Incoming,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let conn = incoming.await?;
    tracing::info!(
        remote = %conn.remote_address(),
        local = ?conn.local_ip(),
        "Incoming LAN connection established"
    );
    let (mut send, mut recv) = conn.accept_bi().await?;
    let noise = handshake_responder(&mut send, &mut recv).await?;
    handle_authenticated_incoming(
        app_handle,
        pending,
        registry,
        AuthenticatedIncoming {
            connection: IncomingConnection::Lan(conn),
            on_transfer_started: None,
        },
        send,
        recv,
        noise,
    )
    .await
}

async fn handle_authenticated_incoming<Runtime, S, R>(
    app_handle: AppHandle<Runtime>,
    pending: Arc<Mutex<std::collections::HashMap<String, PendingIncoming>>>,
    registry: Arc<TransferRegistry>,
    incoming: AuthenticatedIncoming,
    mut send: S,
    mut recv: R,
    mut noise: snow::TransportState,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>>
where
    Runtime: tauri::Runtime,
    S: TransferSendStream,
    R: TransferReceiveStream,
{
    let AuthenticatedIncoming {
        connection,
        on_transfer_started,
    } = incoming;
    let destination = PathBuf::from(
        app_handle
            .state::<AppState>()
            .get_settings()
            .destination_dir,
    );
    tokio::fs::create_dir_all(&destination).await?;
    let approval_handle = app_handle.clone();
    let progress_handle = app_handle.clone();
    let active_transfer = Arc::new(Mutex::new(None));
    let (cancellation_sender, cancellation_receiver) =
        watch::channel(None::<Arc<crate::transfer::cancellation::TransferCancellation>>);
    let was_rejected = Arc::new(AtomicBool::new(false));
    let was_remote_cancelled = Arc::new(AtomicBool::new(false));
    let active_transfer_for_approval = active_transfer.clone();
    let summary = Arc::new(Mutex::new(None));
    let summary_for_approval = summary.clone();
    let was_rejected_for_approval = was_rejected.clone();
    let was_remote_cancelled_for_approval = was_remote_cancelled.clone();
    let registry_for_approval = registry.clone();
    let pending_for_approval = pending.clone();
    let cancellation_sender_for_approval = cancellation_sender.clone();
    let cancellation_wait = async move {
        let mut receiver = cancellation_receiver;
        loop {
            let control = { receiver.borrow().clone() };
            if let Some(control) = control {
                control.cancelled().await;
                return;
            }
            if receiver.changed().await.is_err() {
                return;
            }
        }
    };
    let transfer_connection = connection.clone();
    let result = receive_transfer_with_cancellation(
        &mut send,
        &mut recv,
        &mut noise,
        &destination,
        move |header, peer_cancelled| async move {
            if on_transfer_started.is_some_and(|on_transfer_started| !on_transfer_started()) {
                return false;
            }
            let transfer_id = header.transfer_id.clone();
            let approval_connection = transfer_connection.clone();
            let control = match registry_for_approval.register(transfer_id.clone()).await {
                Ok(control) => control,
                Err(error) => {
                    tracing::warn!(transfer_id, %error, "Duplicate incoming transfer ID");
                    return false;
                }
            };
            if !approval_connection.attach(&control).await {
                registry_for_approval.remove(&transfer_id, &control).await;
                return false;
            }
            *active_transfer_for_approval.lock().await =
                Some((transfer_id.clone(), control.clone()));
            *summary_for_approval.lock().await = Some((header.item_count, header.sender.clone()));
            cancellation_sender_for_approval.send_replace(Some(control.clone()));

            let (tx, mut rx) = mpsc::channel(1);
            // Register the decision before notifying the UI to avoid losing fast responses.
            let inserted = {
                let mut pending = pending_for_approval.lock().await;
                if pending.contains_key(&transfer_id) {
                    false
                } else {
                    pending.insert(transfer_id.clone(), PendingIncoming { tx: tx.clone() });
                    true
                }
            };
            if !inserted {
                registry_for_approval.remove(&transfer_id, &control).await;
                *active_transfer_for_approval.lock().await = None;
                return false;
            }
            let request = IncomingTransferRequest {
                transfer_id: header.transfer_id.clone(),
                sender_device_id: header.sender_device_id,
                sender: header.sender,
                item_count: header.item_count,
                total_size: header.total_size,
            };
            match approval_handle.emit("transfer:incoming", &request) {
                Ok(()) => tracing::info!(transfer_id = %transfer_id, "Incoming request emitted to UI"),
                Err(error) => tracing::error!(transfer_id = %transfer_id, %error, "Could not emit incoming request to UI"),
            }
            notify(
                &approval_handle,
                NotificationKind::Incoming,
                request.item_count,
                request.sender,
            );
            let mut peer_cancelled = peer_cancelled;
            let peer_cancel_wait = async {
                loop {
                    let was_cancelled = *peer_cancelled.borrow();
                    if was_cancelled {
                        break;
                    }
                    if peer_cancelled.changed().await.is_err() {
                        break;
                    }
                }
            };
            let decision = tokio::select! {
                biased;
                _ = control.cancelled() => None,
                _ = peer_cancel_wait => {
                    was_remote_cancelled_for_approval.store(true, Ordering::Release);
                    None
                },
                remote_cancelled = approval_connection.closed() => {
                    if remote_cancelled {
                        was_remote_cancelled_for_approval.store(true, Ordering::Release);
                    }
                    None
                },
                decision = tokio::time::timeout(std::time::Duration::from_secs(60), rx.recv()) => {
                    decision.ok().flatten()
                }
            };
            {
                let mut pending = pending_for_approval.lock().await;
                if pending
                    .get(&transfer_id)
                    .is_some_and(|current| current.tx.same_channel(&tx))
                {
                    pending.remove(&transfer_id);
                }
            }
            let accepted = decision.unwrap_or(false);
            tracing::info!(transfer_id = %transfer_id, accepted, "Incoming request resolved");
            if !accepted
                && !control.is_cancelled()
                && !was_remote_cancelled_for_approval.load(Ordering::Acquire)
            {
                was_rejected_for_approval.store(true, Ordering::Release);
                let _ = approval_handle.emit("transfer:rejected", &transfer_id);
            }
            accepted
        },
        move |progress| {
            let _ = progress_handle.emit("transfer:progress", progress);
        },
        cancellation_wait,
    )
    .await;
    let result = if was_remote_cancelled.load(Ordering::Acquire) {
        Err(Box::new(RemoteTransferCancelled) as Box<dyn std::error::Error + Send + Sync>)
    } else {
        result
    };
    let active = active_transfer.lock().await.take();
    let transfer_context = if let Some((transfer_id, control)) = active {
        pending.lock().await.remove(&transfer_id);
        registry.remove(&transfer_id, &control).await;
        control.close_connection().await;
        Some((transfer_id, control))
    } else {
        None
    };

    let was_cancelled = transfer_context
        .as_ref()
        .is_some_and(|(_, control)| control.is_cancelled());
    if !was_cancelled {
        match &result {
            Ok(receipt) => {
                let _ = app_handle.emit("transfer:complete", receipt);
                if let Some((item_count, sender)) = summary.lock().await.take() {
                    notify(&app_handle, NotificationKind::Received, item_count, sender);
                }
            }
            Err(error) => {
                tracing::error!(%error, "Incoming transfer failed");
                if let Some((transfer_id, _)) = &transfer_context {
                    if !was_rejected.load(Ordering::Acquire) {
                        let _ = app_handle.emit(
                            "transfer:receive-error",
                            &IncomingTransferError {
                                transfer_id: transfer_id.clone(),
                                error: error.to_string(),
                            },
                        );
                    }
                }
            }
        }
    }
    let close_reason = match &result {
        Ok(_) => ChannelCloseReason::Completed,
        Err(error) if was_cancelled || is_remote_transfer_cancellation(error.as_ref()) => {
            ChannelCloseReason::Cancelled
        }
        Err(_) => ChannelCloseReason::ProtocolError,
    };
    let reusable_internet_transfer = connection.is_internet()
        && (result.is_ok()
            || was_cancelled
            || result.as_ref().is_err_and(|error| {
                is_remote_transfer_cancellation(error.as_ref())
                    || is_transfer_rejected(error.as_ref())
            }));
    if !reusable_internet_transfer {
        connection.close(close_reason);
    }
    result.map(|_| ())
}

/// Manages the QUIC listener and pending incoming transfers.
pub struct TransferServer {
    pending: Arc<Mutex<std::collections::HashMap<String, PendingIncoming>>>,
    registry: Arc<TransferRegistry>,
}

impl TransferServer {
    /// Start the QUIC listener on the given port (or fallback to ephemeral port if occupied)
    /// and process incoming connections. Must be called from a context where tauri::async_runtime is available.
    pub fn start(
        app_handle: AppHandle,
        port: u16,
        registry: Arc<TransferRegistry>,
    ) -> Result<(Arc<Self>, u16), Box<dyn std::error::Error>> {
        let (endpoint, bound_port) = tauri::async_runtime::block_on(async {
            let bind_addr: SocketAddr = format!("0.0.0.0:{}", port).parse().unwrap();
            let endpoint = match create_endpoint(bind_addr) {
                Ok(ep) => ep,
                Err(e) => {
                    tracing::warn!(
                        port,
                        %e,
                        "Failed to bind preferred QUIC port, falling back to ephemeral port"
                    );
                    let fallback_addr: SocketAddr = "0.0.0.0:0".parse().unwrap();
                    create_endpoint(fallback_addr)?
                }
            };
            let bound_port = endpoint.local_addr()?.port();
            Ok::<_, Box<dyn std::error::Error>>((endpoint, bound_port))
        })?;
        tracing::info!(bound_port, "QUIC listener started");

        let server = Arc::new(Self {
            pending: Arc::new(Mutex::new(std::collections::HashMap::new())),
            registry,
        });

        let server_ref = server.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                match endpoint.accept().await {
                    Some(incoming) => {
                        let handle = app_handle.clone();
                        let pending = server_ref.pending.clone();
                        let registry = server_ref.registry.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Err(e) =
                                handle_incoming(handle, pending, registry, incoming).await
                            {
                                tracing::error!("Incoming transfer failed: {}", e);
                            }
                        });
                    }
                    None => {
                        tracing::info!("QUIC endpoint closed");
                        break;
                    }
                }
            }
        });

        Ok((server, bound_port))
    }

    pub async fn receive_internet_session<Runtime, F>(
        &self,
        app_handle: AppHandle<Runtime>,
        session: EstablishedInternetSession,
        on_transfer_started: F,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>>
    where
        Runtime: tauri::Runtime,
        F: FnOnce() -> bool + Send + 'static,
    {
        let (channel, send, receive, noise) = session.next_incoming_transfer_parts().await?;
        handle_authenticated_incoming(
            app_handle,
            self.pending.clone(),
            self.registry.clone(),
            AuthenticatedIncoming {
                connection: IncomingConnection::Internet(channel),
                on_transfer_started: Some(Box::new(on_transfer_started)),
            },
            send,
            receive,
            noise,
        )
        .await
    }

    /// Respond to a pending incoming transfer.
    pub async fn respond(&self, transfer_id: &str, accepted: bool) {
        let mut pending = self.pending.lock().await;
        if let Some(p) = pending.remove(transfer_id) {
            let _ = p.tx.send(accepted).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc as std_mpsc;
    use std::time::{Duration, Instant};

    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::Listener;

    use super::*;
    use crate::crypto::noise::handshake_initiator;
    use crate::notifications::test_support::Sink;
    use crate::notifications::Message;
    use crate::state::settings::Settings;
    use crate::transfer::sender::send_transfer;

    const WAIT: Duration = Duration::from_secs(20);

    struct TempDir(PathBuf);

    impl Drop for TempDir {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    fn device(display_name: &str) -> DeviceIdentity {
        DeviceIdentity {
            device_id: "sender-id".into(),
            display_name: display_name.into(),
            hostname: "lab.local".into(),
            platform: "linux".into(),
        }
    }

    /// Send two files over loopback to the production receiver and answer the
    /// request. Returns whether the sender succeeded and the emitted events.
    async fn transfer(notifications: bool, accepted: bool, sink: Sink) -> (bool, Vec<String>) {
        let root =
            TempDir(std::env::temp_dir().join(format!("dukto-server-{}", uuid::Uuid::new_v4())));
        let files = ["a.txt", "b.txt"].map(|name| root.0.join(name));
        std::fs::create_dir_all(&root.0).unwrap();
        for file in &files {
            std::fs::write(file, "hello").unwrap();
        }
        Settings {
            destination_dir: root.0.join("received").to_string_lossy().into_owned(),
            notifications,
            ..Settings::default()
        }
        .save(&root.0)
        .unwrap();

        let app = mock_builder()
            .build(mock_context(noop_assets()))
            .expect("failed to build the mock app");
        app.manage(AppState::new(device("Receiver"), root.0.clone()));
        app.manage(sink);
        let handle: AppHandle<MockRuntime> = app.handle().clone();
        let events = Arc::new(std::sync::Mutex::new(Vec::new()));
        for name in [
            "transfer:incoming",
            "transfer:rejected",
            "transfer:complete",
        ] {
            let events = events.clone();
            handle.listen_any(name, move |_| events.lock().unwrap().push(name.to_owned()));
        }

        let listener = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
        let address = listener.local_addr().unwrap();
        let pending = Arc::new(Mutex::new(std::collections::HashMap::new()));
        let server = TransferServer {
            pending: pending.clone(),
            registry: Arc::new(TransferRegistry::default()),
        };
        let registry = server.registry.clone();
        let receiver = tokio::spawn(async move {
            let connection = listener.accept().await.unwrap().await.unwrap();
            let (mut send, mut recv) = connection.accept_bi().await.unwrap();
            let noise = handshake_responder(&mut send, &mut recv).await.unwrap();
            let incoming = AuthenticatedIncoming {
                connection: IncomingConnection::Lan(connection),
                on_transfer_started: None,
            };
            let _ = handle_authenticated_incoming(
                handle, pending, registry, incoming, send, recv, noise,
            )
            .await;
        });

        let client = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
        let sender = tokio::spawn(async move {
            let connection = client.connect(address, "localhost").unwrap().await.unwrap();
            let (mut send, mut recv) = connection.open_bi().await.unwrap();
            let mut noise = handshake_initiator(&mut send, &mut recv).await.unwrap();
            send_transfer(
                &mut send,
                &mut recv,
                &mut noise,
                &files,
                "transfer-1",
                &device("Ana"),
                |_| {},
            )
            .await
            .is_ok()
        });

        let sent = tokio::time::timeout(WAIT, async {
            while !server.pending.lock().await.contains_key("transfer-1") {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            server.respond("transfer-1", accepted).await;
            let sent = sender.await.unwrap();
            receiver.await.unwrap();
            sent
        })
        .await
        .expect("the transfer did not finish");
        let events = events.lock().unwrap().clone();
        (sent, events)
    }

    fn recorder() -> (Sink, std_mpsc::Receiver<Message>) {
        let (tx, rx) = std_mpsc::channel();
        let sink = Sink(Box::new(move |message| {
            tx.send(message).map_err(|error| error.to_string())
        }));
        (sink, rx)
    }

    /// Notifications run on other threads, so their order is not fixed.
    fn messages(rx: &std_mpsc::Receiver<Message>, count: usize) -> Vec<(String, String)> {
        let mut messages: Vec<_> = (0..count)
            .map(|_| rx.recv_timeout(WAIT).expect("a notification is missing"))
            .map(|message| (message.title, message.body))
            .collect();
        messages.sort();
        messages
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn accepted_transfer_notifies_the_request_and_the_result() {
        let (sink, rx) = recorder();
        let (sent, events) = transfer(true, true, sink).await;
        assert!(sent);
        assert_eq!(events, ["transfer:incoming", "transfer:complete"]);
        let body = "2 items from Ana@lab".to_owned();
        assert_eq!(
            messages(&rx, 2),
            [
                ("Incoming transfer".to_owned(), body.clone()),
                ("Transfer received".to_owned(), body),
            ]
        );
        assert!(rx.recv_timeout(Duration::from_millis(200)).is_err());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn rejected_transfer_notifies_only_the_request() {
        let (sink, rx) = recorder();
        let (sent, events) = transfer(true, false, sink).await;
        assert!(!sent);
        assert_eq!(events, ["transfer:incoming", "transfer:rejected"]);
        assert_eq!(messages(&rx, 1)[0].0, "Incoming transfer");
        assert!(rx.recv_timeout(Duration::from_millis(200)).is_err());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn disabled_notifications_do_not_change_the_events() {
        let (sink, rx) = recorder();
        let (sent, events) = transfer(false, true, sink).await;
        assert!(sent);
        assert_eq!(events, ["transfer:incoming", "transfer:complete"]);
        assert!(rx.recv_timeout(Duration::from_millis(200)).is_err());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn failing_notifications_do_not_affect_the_transfer() {
        let (tx, rx) = std_mpsc::channel();
        let sink = Sink(Box::new(move |message| {
            tx.send(message).unwrap();
            Err("the system refused".to_owned())
        }));
        let (sent, events) = transfer(true, true, sink).await;
        assert!(sent);
        assert_eq!(events, ["transfer:incoming", "transfer:complete"]);
        assert_eq!(messages(&rx, 2).len(), 2);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn slow_notifications_do_not_delay_the_transfer() {
        const STUCK: Duration = Duration::from_secs(6);
        let (tx, rx) = std_mpsc::channel();
        let sink = Sink(Box::new(move |message| {
            std::thread::sleep(STUCK);
            tx.send(message).map_err(|error| error.to_string())
        }));
        let started = Instant::now();
        let (sent, events) = transfer(true, true, sink).await;
        assert!(started.elapsed() < STUCK, "the transfer waited");
        assert!(sent);
        assert_eq!(events, ["transfer:incoming", "transfer:complete"]);
        assert_eq!(messages(&rx, 2).len(), 2);
    }
}
