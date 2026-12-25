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
use crate::notifications::{notify_incoming, notify_received};
use crate::platform::android_background::TransferWakeLock;
use crate::protocol::types::REQUEST_TIMEOUT;
use crate::state::app_state::AppState;
use crate::state::device::DeviceIdentity;
use crate::transfer::cancellation::TransferRegistry;
use crate::transfer::channel::{
    AuthenticatedChannel, ChannelCloseReason, TransferReceiveStream, TransferSendStream,
};
use crate::transfer::quic::create_endpoint;
use crate::transfer::receiver::{is_transfer_rejected, receive_cancellable_transfer};
use crate::transfer::silence::SilenceWatch;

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

    /// How many packets came from the other device.
    fn received_packets(&self) -> u64 {
        match self {
            Self::Lan(connection) => connection.stats().udp_rx.datagrams,
            Self::Internet(channel) => channel.received_packets(),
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
    // Held from the approval to the end of the transfer, however it ends.
    let wake_lock = Arc::new(std::sync::OnceLock::new());
    let wake_lock_for_approval = wake_lock.clone();
    let silence = Arc::new(std::sync::OnceLock::new());
    let silence_for_approval = silence.clone();
    let wake_lock_for_progress = wake_lock.clone();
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
    let result = receive_cancellable_transfer(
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
            // Gone as soon as this request is answered, cancelled, or expired.
            let _request_notification = notify_incoming(
                &approval_handle,
                &transfer_id,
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
            let mut expired = false;
            let mut decision = tokio::select! {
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
                decision = tokio::time::timeout(REQUEST_TIMEOUT, rx.recv()) => {
                    expired = decision.is_err();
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
                } else if expired {
                    // Someone was already told that an answer in the last moment counts.
                    decision = rx.try_recv().ok();
                }
            }
            let accepted = decision.unwrap_or(false);
            tracing::info!(transfer_id = %transfer_id, accepted, "Incoming request resolved");
            if accepted {
                // The answer may come from a notification, so the UI is always told.
                let _ = approval_handle.emit("transfer:accepted", &transfer_id);
                let _ = wake_lock_for_approval
                    .set(TransferWakeLock::hold(&approval_handle, &transfer_id));
                let watched = approval_connection.clone();
                let _ = silence_for_approval.set(SilenceWatch::start(
                    &approval_handle,
                    &transfer_id,
                    move || watched.received_packets(),
                ));
            }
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
            if let Some(wake_lock) = wake_lock_for_progress.get() {
                wake_lock.renew();
            }
        },
        cancellation_wait,
        move || {
            if let Some(control) = cancellation_sender.borrow().as_ref() {
                control.mark_saved();
            }
        },
    )
    .await;
    drop(wake_lock);
    drop(silence);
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
    match &result {
        Ok(receipt) => {
            let _ = app_handle.emit("transfer:complete", receipt);
            if let Some((item_count, sender)) = summary.lock().await.take() {
                notify_received(&app_handle, &receipt.transfer_id, item_count, sender);
            }
        }
        Err(_) if was_cancelled => {}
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
    /// Without the local network, for the tests of a connection over the internet.
    #[cfg(test)]
    pub(crate) fn for_test() -> Self {
        Self {
            pending: Arc::default(),
            registry: Arc::default(),
        }
    }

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

    /// Respond to a pending incoming transfer. Returns whether this answer is the
    /// one that counts: a request that was already answered or has ended ignores it.
    pub async fn respond(&self, transfer_id: &str, accepted: bool) -> bool {
        let mut pending = self.pending.lock().await;
        match pending.remove(transfer_id) {
            // The channel has room for the only answer it can get.
            Some(request) => request.tx.send(accepted).await.is_ok(),
            None => false,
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
    use crate::platform::android_background::test_support::Recorder;
    use crate::platform::android_background::{answer_request, Call};
    use crate::state::settings::Settings;
    use crate::transfer::quic::IDLE_LIMIT;
    use crate::transfer::sender::send_transfer;

    const WAIT: Duration = Duration::from_secs(20);
    const ACCEPTED_EVENTS: [&str; 3] = [
        "transfer:incoming",
        "transfer:accepted",
        "transfer:complete",
    ];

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

    /// The production receiver over loopback, with files to send to it.
    struct Harness {
        app: tauri::App<MockRuntime>,
        server: Arc<TransferServer>,
        address: SocketAddr,
        events: Arc<std::sync::Mutex<Vec<String>>>,
        finished: mpsc::UnboundedReceiver<()>,
        root: TempDir,
    }

    impl Harness {
        fn start(notifications: bool, prepare: impl FnOnce(&tauri::App<MockRuntime>)) -> Self {
            let root = TempDir(
                std::env::temp_dir().join(format!("dukto-server-{}", uuid::Uuid::new_v4())),
            );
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
            prepare(&app);
            let handle: AppHandle<MockRuntime> = app.handle().clone();
            let events = Arc::new(std::sync::Mutex::new(Vec::new()));
            for name in [
                "transfer:incoming",
                "transfer:accepted",
                "transfer:rejected",
                "transfer:complete",
            ] {
                let events = events.clone();
                handle.listen_any(name, move |_| events.lock().unwrap().push(name.to_owned()));
            }

            let listener = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
            let address = listener.local_addr().unwrap();
            let server = Arc::new(TransferServer {
                pending: Arc::new(Mutex::new(std::collections::HashMap::new())),
                registry: Arc::new(TransferRegistry::default()),
            });
            let (done, finished) = mpsc::unbounded_channel();
            let (pending, registry) = (server.pending.clone(), server.registry.clone());
            tokio::spawn(async move {
                while let Some(incoming) = listener.accept().await {
                    let (handle, done) = (handle.clone(), done.clone());
                    let (pending, registry) = (pending.clone(), registry.clone());
                    tokio::spawn(async move {
                        let connection = incoming.await.unwrap();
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
                        let _ = done.send(());
                    });
                }
            });
            Self {
                app,
                server,
                address,
                events,
                finished,
                root,
            }
        }

        /// Send two files of the given size. The task returns whether it worked.
        fn send(&self, transfer_id: &'static str, size: u64) -> tokio::task::JoinHandle<bool> {
            let folder = self.root.0.join(transfer_id);
            std::fs::create_dir_all(&folder).unwrap();
            let files = ["a.txt", "b.txt"].map(|name| folder.join(name));
            for file in &files {
                std::fs::File::create(file).unwrap().set_len(size).unwrap();
            }
            let address = self.address;
            tokio::spawn(async move {
                let client = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
                let connection = client.connect(address, "localhost").unwrap().await.unwrap();
                let (mut send, mut recv) = connection.open_bi().await.unwrap();
                let mut noise = handshake_initiator(&mut send, &mut recv).await.unwrap();
                send_transfer(
                    &mut send,
                    &mut recv,
                    &mut noise,
                    &files,
                    transfer_id,
                    &device("Ana"),
                    |_| {},
                )
                .await
                .is_ok()
            })
        }

        async fn wait_for_request(&self, transfer_id: &str) {
            tokio::time::timeout(WAIT, async {
                while !self.server.pending.lock().await.contains_key(transfer_id) {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
            .await
            .expect("the request did not arrive");
        }

        async fn wait_for_end(&mut self) {
            self.wait_for_end_within(WAIT).await;
        }

        async fn wait_for_end_within(&mut self, limit: Duration) {
            tokio::time::timeout(limit, self.finished.recv())
                .await
                .expect("the transfer did not finish")
                .unwrap();
        }

        /// What Android was asked to do for one transfer, once `last` was asked.
        async fn android_calls(&self, transfer_id: &str, last: &str) -> Vec<&'static str> {
            let calls = || -> Vec<&'static str> {
                let recorder = self.app.state::<Recorder>();
                let calls = recorder.0.lock().unwrap();
                calls
                    .iter()
                    .filter_map(|call| match call {
                        Call::ShowRequest { transfer_id, .. } => Some((transfer_id, "show")),
                        Call::WithdrawRequest { transfer_id } => Some((transfer_id, "withdraw")),
                        Call::ShowReceived { transfer_id, .. } => Some((transfer_id, "received")),
                        Call::HoldWakeLock { transfer_id } => Some((transfer_id, "hold")),
                        Call::ReleaseWakeLock { transfer_id } => Some((transfer_id, "release")),
                        Call::StartService { .. } | Call::StopService => None,
                    })
                    .filter(|(id, _)| *id == transfer_id)
                    .map(|(_, name)| name)
                    .collect()
            };
            tokio::time::timeout(WAIT, async {
                while !calls().contains(&last) {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
            .await
            .unwrap_or_else(|_| panic!("{last} is missing for {transfer_id}: {:?}", calls()));
            // Leaves time for a call that should not come.
            tokio::time::sleep(Duration::from_millis(100)).await;
            calls()
        }
    }

    fn android() -> Harness {
        Harness::start(true, |app| {
            app.manage(Recorder::default());
        })
    }

    /// Send two files and answer the request. Returns whether the sender
    /// succeeded and the emitted events.
    async fn transfer(notifications: bool, accepted: bool, sink: Sink) -> (bool, Vec<String>) {
        let mut harness = Harness::start(notifications, |app| {
            app.manage(sink);
        });
        let sender = harness.send("transfer-1", 5);
        harness.wait_for_request("transfer-1").await;
        harness.server.respond("transfer-1", accepted).await;
        let sent = tokio::time::timeout(WAIT, sender).await.unwrap().unwrap();
        harness.wait_for_end().await;
        let events = harness.events.lock().unwrap().clone();
        (sent, events)
    }

    fn answer(transfer_id: &str, accepted: bool) -> String {
        serde_json::json!({ "transferId": transfer_id, "accepted": accepted }).to_string()
    }

    /// Two filtered lists, because requests and wake locks take separate ways
    /// to the queue and only the order inside each one matters.
    fn split(calls: &[&'static str]) -> (Vec<&'static str>, Vec<&'static str>) {
        calls
            .iter()
            .partition(|call| !matches!(**call, "hold" | "release"))
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn notification_answers_reach_only_their_own_request() {
        let mut harness = android();
        let (first, second) = (harness.send("one", 5), harness.send("two", 5));
        harness.wait_for_request("one").await;
        harness.wait_for_request("two").await;

        answer_request(&harness.server, &answer("two", false)).await;
        assert!(!second.await.unwrap());
        harness.wait_for_end().await;
        assert!(harness.server.pending.lock().await.contains_key("one"));
        answer_request(&harness.server, &answer("one", true)).await;
        assert!(first.await.unwrap());
        harness.wait_for_end().await;

        let two = harness.android_calls("two", "withdraw").await;
        assert_eq!(two, ["show", "withdraw"]);
        let one = harness.android_calls("one", "received").await;
        let (notifications, wake_lock) = split(&one);
        assert_eq!(wake_lock, ["hold", "release"]);
        assert_eq!(notifications[0], "show");
        assert_eq!(notifications.len(), 3);
        assert!(notifications.contains(&"withdraw"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn only_the_first_answer_counts() {
        let mut harness = android();
        let sender = harness.send("one", 5);
        harness.wait_for_request("one").await;
        answer_request(&harness.server, &answer("one", true)).await;
        assert!(!harness.server.respond("one", false).await);
        assert!(!harness.server.respond("one", true).await);
        assert!(sender.await.unwrap());
        harness.wait_for_end().await;

        answer_request(&harness.server, &answer("one", false)).await;
        answer_request(&harness.server, &answer("unknown", true)).await;
        answer_request(&harness.server, "not json").await;
        let events = harness.events.lock().unwrap().clone();
        assert_eq!(events, ACCEPTED_EVENTS);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn answer_tells_whether_it_counted() {
        for accepted in [true, false] {
            let mut harness = android();
            let sender = harness.send("one", 5);
            harness.wait_for_request("one").await;
            assert!(!harness.server.respond("other", accepted).await);
            assert!(harness.server.respond("one", accepted).await);
            assert!(!harness.server.respond("one", !accepted).await);
            assert!(!harness.server.respond("one", accepted).await);
            assert_eq!(sender.await.unwrap(), accepted);
            harness.wait_for_end().await;
        }
        let mut harness = android();
        let _sender = harness.send("one", 5);
        harness.wait_for_request("one").await;
        assert!(harness.server.registry.cancel("one").await);
        harness.wait_for_end().await;
        assert!(!harness.server.respond("one", true).await);
    }

    /// Exactly one of the two counts, and the transfer follows it.
    #[tokio::test(flavor = "multi_thread")]
    async fn only_one_of_two_simultaneous_answers_counts() {
        for _ in 0..20 {
            let mut harness = android();
            let sender = harness.send("one", 5);
            harness.wait_for_request("one").await;
            let [accept, reject] = [true, false].map(|accepted| {
                let server = harness.server.clone();
                tokio::spawn(async move { server.respond("one", accepted).await })
            });
            let (accept, reject) = (accept.await.unwrap(), reject.await.unwrap());
            assert_ne!(accept, reject);
            assert_eq!(sender.await.unwrap(), accept);
            harness.wait_for_end().await;
        }
    }

    /// Waits for the real deadline, so it takes a minute.
    #[tokio::test(flavor = "multi_thread")]
    async fn answer_that_counts_just_before_it_expires_is_followed() {
        let mut harness = android();
        let started = Instant::now();
        let sender = harness.send("one", 5);
        harness.wait_for_request("one").await;
        tokio::time::sleep(REQUEST_TIMEOUT - Duration::from_secs(2)).await;
        // The answer waits for the lock first, and the deadline passes behind it.
        let pending = harness.server.pending.lock().await;
        let server = harness.server.clone();
        let answer = tokio::spawn(async move { server.respond("one", true).await });
        tokio::time::sleep(Duration::from_secs(4)).await;
        assert!(started.elapsed() > REQUEST_TIMEOUT);
        assert!(!answer.is_finished());
        drop(pending);

        assert!(answer.await.unwrap());
        assert!(sender.await.unwrap());
        harness.wait_for_end().await;
        assert_eq!(*harness.events.lock().unwrap(), ACCEPTED_EVENTS);
    }

    /// The other order of the test above. It takes a minute too.
    #[tokio::test(flavor = "multi_thread")]
    async fn answer_just_after_it_expires_does_not_count() {
        let mut harness = android();
        let sender = harness.send("one", 5);
        harness.wait_for_request("one").await;
        tokio::time::sleep(REQUEST_TIMEOUT - Duration::from_secs(2)).await;
        // The deadline waits for the lock first, and the answer comes behind it.
        let pending = harness.server.pending.lock().await;
        tokio::time::sleep(Duration::from_secs(4)).await;
        let server = harness.server.clone();
        let answer = tokio::spawn(async move { server.respond("one", true).await });
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(!answer.is_finished());
        drop(pending);

        assert!(!answer.await.unwrap());
        assert!(!sender.await.unwrap());
        harness.wait_for_end().await;
        let events = harness.events.lock().unwrap().clone();
        assert_eq!(events, ["transfer:incoming", "transfer:rejected"]);
        // Nothing is left that would block an update.
        assert!(harness.server.registry.begin_update().await.is_ok());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn request_notification_goes_away_when_the_sender_leaves() {
        let mut harness = android();
        let sender = harness.send("one", 5);
        harness.wait_for_request("one").await;
        sender.abort();
        harness.wait_for_end_within(IDLE_LIMIT + WAIT).await;
        let calls = harness.android_calls("one", "withdraw").await;
        assert_eq!(calls, ["show", "withdraw"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn request_notification_goes_away_when_it_is_cancelled_here() {
        let mut harness = android();
        let _sender = harness.send("one", 5);
        harness.wait_for_request("one").await;
        assert!(harness.server.registry.cancel("one").await);
        harness.wait_for_end().await;
        let calls = harness.android_calls("one", "withdraw").await;
        assert_eq!(calls, ["show", "withdraw"]);
    }

    /// Waits for the real deadline, so it takes a minute.
    #[tokio::test(flavor = "multi_thread")]
    async fn request_notification_goes_away_when_it_expires() {
        let mut harness = android();
        let started = Instant::now();
        let sender = harness.send("one", 5);
        harness.wait_for_request("one").await;
        tokio::time::sleep(Duration::from_secs(58)).await;
        assert_eq!(harness.android_calls("one", "show").await, ["show"]);

        assert!(!sender.await.unwrap());
        assert!(started.elapsed() >= Duration::from_secs(60));
        harness.wait_for_end().await;
        let calls = harness.android_calls("one", "withdraw").await;
        assert_eq!(calls, ["show", "withdraw"]);
        let events = harness.events.lock().unwrap().clone();
        assert_eq!(events, ["transfer:incoming", "transfer:rejected"]);
        assert!(!harness.server.respond("one", true).await);
        // Nothing is left that would block an update.
        assert!(harness.server.registry.begin_update().await.is_ok());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn wake_lock_is_released_when_the_transfer_fails() {
        let mut harness = android();
        let sender = harness.send("one", 400 * 1024 * 1024);
        harness.wait_for_request("one").await;
        assert!(harness.android_calls("one", "show").await == ["show"]);
        answer_request(&harness.server, &answer("one", true)).await;
        harness.android_calls("one", "hold").await;
        sender.abort();
        // The sender says goodbye in one packet, which a busy computer can drop. The transfer then
        // ends at the idle limit of the connection.
        harness.wait_for_end_within(IDLE_LIMIT + WAIT).await;
        let calls = harness.android_calls("one", "release").await;
        assert_eq!(split(&calls).1, ["hold", "release"]);
        assert!(!calls.contains(&"received"));
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Canceller {
        Sender,
        Receiver,
    }

    /// Cancels when the first or the last of two files is saved. Returns whether the cancellation
    /// counted, what the sender got, and the events of the receiver after the answer.
    async fn cancel_after_a_file(
        internet: bool,
        canceller: Canceller,
        last_file: bool,
    ) -> (bool, Result<u64, String>, Vec<String>) {
        use crate::internet::pairing::DUKTO_INTERNET_ALPN;
        use iroh::endpoint::presets;

        let harness = Harness::start(false, |_| {});
        let endpoint = || async {
            iroh::Endpoint::builder(presets::Minimal)
                .alpns(vec![DUKTO_INTERNET_ALPN.to_vec()])
                .clear_relay_transports()
                .clear_ip_transports()
                .bind_addr("127.0.0.1:0")
                .unwrap()
                .bind()
                .await
                .unwrap()
        };
        let handle = harness.app.handle().clone();
        let events = Arc::new(std::sync::Mutex::new(Vec::new()));
        for name in ["transfer:complete", "transfer:receive-error"] {
            let events = events.clone();
            handle.listen_any(name, move |event| {
                let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
                let error = payload["error"].as_str().unwrap_or_default();
                let line = format!("{name} {error}").trim_end().to_owned();
                events.lock().unwrap().push(line);
            });
        }

        // The listener runs inside the receive, so the receiver stands still during it.
        let sender_control = TransferRegistry::default()
            .register("late".into())
            .await
            .unwrap();
        let counted = Arc::new(AtomicBool::new(false));
        let (left, sender_left) = std_mpsc::channel::<()>();
        let once = std::sync::Mutex::new(Some(sender_left));
        let total = 5 + 512 * 1024;
        let (control, registry) = (sender_control.clone(), harness.server.registry.clone());
        let counted_here = counted.clone();
        handle.listen_any("transfer:progress", move |event| {
            let progress: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let saved = progress["item_progress"]["completed"] == true;
            if !saved || (last_file && progress["bytes_sent"] != total) {
                return;
            }
            let Some(sender_left) = once.lock().unwrap().take() else {
                return;
            };
            tokio::task::block_in_place(|| {
                let runtime = tokio::runtime::Handle::current();
                let cancelled = match canceller {
                    Canceller::Sender => runtime.block_on(control.cancel()),
                    Canceller::Receiver => runtime.block_on(registry.cancel("late")),
                };
                counted_here.store(cancelled, Ordering::Release);
                if canceller == Canceller::Sender {
                    let _ = sender_left.recv_timeout(WAIT);
                }
            });
        });

        let folder = harness.root.0.join("late");
        std::fs::create_dir_all(&folder).unwrap();
        let files = [("a.txt", 5), ("b.txt", 512 * 1024)].map(|(name, size)| {
            let path = folder.join(name);
            std::fs::write(&path, vec![1; size]).unwrap();
            path
        });
        let sent = if internet {
            let (server, client) = (endpoint().await, endpoint().await);
            let (outgoing, incoming) =
                tokio::join!(client.connect(server.addr(), DUKTO_INTERNET_ALPN), async {
                    server.accept().await.unwrap().await.unwrap()
                });
            let outgoing = outgoing.unwrap();
            // The second transfer uses the same connection.
            let mut results = Vec::new();
            for transfer_id in ["late", "next"] {
                let (handle, connection) = (handle.clone(), incoming.clone());
                let (pending, registry) = (
                    harness.server.pending.clone(),
                    harness.server.registry.clone(),
                );
                let receiving = tokio::spawn(async move {
                    let (mut send, mut recv) = connection.accept_bi().await.unwrap();
                    let noise = handshake_responder(&mut send, &mut recv).await.unwrap();
                    let incoming = AuthenticatedIncoming {
                        connection: IncomingConnection::Internet(IrohAuthenticatedChannel::new(
                            connection,
                        )),
                        on_transfer_started: None,
                    };
                    let _ = handle_authenticated_incoming(
                        handle, pending, registry, incoming, send, recv, noise,
                    )
                    .await;
                });
                let (send, recv) = outgoing.open_bi().await.unwrap();
                let control = if transfer_id == "late" {
                    sender_control.clone()
                } else {
                    TransferRegistry::default()
                        .register("next".into())
                        .await
                        .unwrap()
                };
                let sending = send_with_control(send, recv, &files, transfer_id, &control);
                let (sent, ()) = tokio::join!(sending, async {
                    harness.wait_for_request(transfer_id).await;
                    harness.server.respond(transfer_id, true).await;
                });
                let _ = left.send(());
                tokio::time::timeout(WAIT, receiving)
                    .await
                    .unwrap()
                    .unwrap();
                results.push(sent);
            }
            assert_eq!(results.pop(), Some(Ok(total)), "the session did not go on");
            assert_eq!(events.lock().unwrap().pop().unwrap(), "transfer:complete");
            client.close().await;
            server.close().await;
            results.pop().unwrap()
        } else {
            let mut harness = harness;
            let client = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
            let connection = client
                .connect(harness.address, "localhost")
                .unwrap()
                .await
                .unwrap();
            let (send, recv) = connection.open_bi().await.unwrap();
            let sending = send_with_control(send, recv, &files, "late", &sender_control);
            let (sent, ()) = tokio::join!(sending, async {
                harness.wait_for_request("late").await;
                harness.server.respond("late", true).await;
            });
            // The send command closes the connection like this.
            if sender_control.is_cancelled() {
                crate::crypto::noise::close_for_transfer_cancellation(&connection);
            }
            let _ = left.send(());
            harness.wait_for_end().await;
            sent
        };
        let events = events.lock().unwrap().clone();
        (counted.load(Ordering::Acquire), sent, events)
    }

    async fn send_with_control<S: TransferSendStream, R: TransferReceiveStream>(
        mut send: S,
        mut recv: R,
        files: &[PathBuf],
        transfer_id: &str,
        control: &crate::transfer::cancellation::TransferCancellation,
    ) -> Result<u64, String> {
        use crate::transfer::sender::{send_transfer_with_cancellation, CancellableSendCallbacks};

        let mut noise = handshake_initiator(&mut send, &mut recv).await.unwrap();
        send_transfer_with_cancellation(
            &mut send,
            &mut recv,
            &mut noise,
            files,
            transfer_id,
            &device("Ana"),
            CancellableSendCallbacks {
                cancelled: control.cancelled(),
                on_progress: |_: &_| {},
                on_accepted: || {},
            },
        )
        .await
        .map_err(|error| error.to_string())
    }

    const SAVED_BYTES: u64 = 5 + 512 * 1024;
    const PEER_CANCELLED: &str = "Transfer cancelled by the remote peer";

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn receiver_cannot_cancel_what_is_already_saved() {
        for internet in [true, false] {
            let (counted, sent, events) =
                cancel_after_a_file(internet, Canceller::Receiver, true).await;
            assert!(!counted, "internet: {internet}");
            assert_eq!(sent, Ok(SAVED_BYTES), "internet: {internet}");
            assert_eq!(events, ["transfer:complete"], "internet: {internet}");
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn receiver_cancels_with_a_file_missing_and_nobody_sees_a_failure() {
        for internet in [true, false] {
            let (counted, sent, events) =
                cancel_after_a_file(internet, Canceller::Receiver, false).await;
            assert!(counted, "internet: {internet}");
            assert_eq!(sent, Err(PEER_CANCELLED.to_owned()), "internet: {internet}");
            assert!(events.is_empty(), "internet: {internet}: {events:?}");
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn sender_cancels_after_everything_is_saved_and_the_receiver_shows_it_received() {
        for internet in [true, false] {
            let (counted, sent, events) =
                cancel_after_a_file(internet, Canceller::Sender, true).await;
            assert!(counted, "internet: {internet}");
            assert_eq!(
                sent,
                Err("Transfer cancelled".to_owned()),
                "internet: {internet}"
            );
            assert_eq!(events, ["transfer:complete"], "internet: {internet}");
        }
    }

    /// The request, the way the server of a Linux desktop sees it.
    #[cfg(all(feature = "desktop", unix))]
    mod notification_server {
        use tauri::Manager;

        use super::*;
        use crate::platform::desktop_lifecycle::test_support::ShownWindows;
        use crate::platform::desktop_notification::test_support::{settle, wait_until, Server};

        async fn desktop() -> (Harness, Server) {
            let harness = Harness::start(true, |_| {});
            let server = Server::start(harness.app.handle()).await;
            (harness, server)
        }

        async fn wait_for_shown(server: &Server, count: usize) -> Vec<u32> {
            wait_until("the notifications", || server.shown().len() >= count).await;
            server.shown().into_iter().map(|(id, ..)| id).collect()
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn each_answer_removes_only_the_notification_of_its_request() {
            let (mut harness, server) = desktop().await;
            let first = harness.send("one", 5);
            let one = wait_for_shown(&server, 1).await[0];
            let second = harness.send("two", 5);
            let two = wait_for_shown(&server, 2).await[1];
            settle().await;
            assert!(server.closed().is_empty());

            harness.server.respond("two", false).await;
            assert!(!second.await.unwrap());
            harness.wait_for_end().await;
            wait_until("the second to close", || !server.closed().is_empty()).await;
            settle().await;
            assert_eq!(server.closed(), [two]);

            harness.server.respond("one", true).await;
            assert!(first.await.unwrap());
            harness.wait_for_end().await;
            wait_until("the first to close", || server.closed().len() == 2).await;
            assert_eq!(server.closed(), [two, one]);
            // The result stays until the person closes it.
            wait_for_shown(&server, 3).await;
            settle().await;
            assert_eq!(server.shown()[2].1, "Transfer received");
            assert_eq!(server.closed().len(), 2);
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn click_shows_the_window_and_does_not_answer() {
            let (mut harness, server) = desktop().await;
            let sender = harness.send("one", 5);
            let id = wait_for_shown(&server, 1).await[0];
            server.click(id).await;
            let shown = || {
                let shown = harness.app.state::<ShownWindows>();
                let count = shown.0.lock().unwrap().len();
                count
            };
            wait_until("the window", || shown() == 1).await;
            assert!(harness.server.pending.lock().await.contains_key("one"));

            // A click and an answer on screen at the same time.
            tokio::join!(server.click(id), harness.server.respond("one", true));
            assert!(sender.await.unwrap());
            harness.wait_for_end().await;
            wait_until("the notification to close", || server.closed() == [id]).await;
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn cancelled_and_abandoned_requests_remove_their_notifications() {
            let (mut harness, server) = desktop().await;
            let _cancelled = harness.send("one", 5);
            let one = wait_for_shown(&server, 1).await[0];
            assert!(harness.server.registry.cancel("one").await);
            harness.wait_for_end().await;
            wait_until("the cancelled one", || server.closed() == [one]).await;

            let abandoned = harness.send("two", 5);
            let two = wait_for_shown(&server, 2).await[1];
            abandoned.abort();
            harness.wait_for_end_within(IDLE_LIMIT + WAIT).await;
            wait_until("the abandoned one", || server.closed() == [one, two]).await;
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn markup_in_a_name_reaches_the_server_escaped() {
            let harness = Harness::start(true, |_| {});
            let server = Server::start(harness.app.handle()).await;
            let sender = DeviceIdentity {
                display_name: "<b>A & B</b>\n".into(),
                ..device("")
            };
            notify_received(harness.app.handle(), "one", 1, Some(sender));
            wait_for_shown(&server, 1).await;
            assert_eq!(
                server.shown()[0].2,
                "1 item from &lt;b&gt;A &amp; B&lt;/b&gt;@lab"
            );
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn broken_server_does_not_affect_the_transfer() {
            let mut harness = Harness::start(true, |_| {});
            let server =
                Server::with(harness.app.handle(), &["actions"], Duration::ZERO, true).await;
            let sender = harness.send("one", 5);
            harness.wait_for_request("one").await;
            harness.server.respond("one", true).await;
            assert!(sender.await.unwrap());
            harness.wait_for_end().await;
            assert_eq!(*harness.events.lock().unwrap(), ACCEPTED_EVENTS);
            assert!(server.calls().is_empty());
        }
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
        assert_eq!(events, ACCEPTED_EVENTS);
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
        assert_eq!(events, ACCEPTED_EVENTS);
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
        assert_eq!(events, ACCEPTED_EVENTS);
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
        assert_eq!(events, ACCEPTED_EVENTS);
        assert_eq!(messages(&rx, 2).len(), 2);
    }
}
