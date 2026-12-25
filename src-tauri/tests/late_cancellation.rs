//! What both devices show when a person cancels, at each moment of a transfer.
//!
//! The moments are signals of the connection and of the receiver, never a delay.

use std::{
    path::PathBuf,
    pin::Pin,
    sync::mpsc as std_mpsc,
    task::{Context, Poll},
    time::Duration,
};

use dukto_lib::{
    crypto::noise::{
        handshake_initiator, handshake_responder, is_remote_transfer_cancellation,
        TransferCancelled,
    },
    internet::pairing::DUKTO_INTERNET_ALPN,
    protocol::types::{TransferProgress, TRANSFER_CANCEL_CLOSE_CODE, TRANSFER_CANCEL_CLOSE_REASON},
    state::device::DeviceIdentity,
    transfer::{
        channel::{TransferReceiveStream, TransferSendStream, TransferStreamError},
        quic::create_endpoint,
        receiver::receive_transfer_with_cancellation,
        sender::{send_transfer, send_transfer_with_cancellation, CancellableSendCallbacks},
    },
};
use iroh::{
    endpoint::presets, test_utils::run_relay_server, tls::CaTlsConfig, Endpoint, EndpointAddr,
    RelayMap, RelayMode, TransportAddr,
};
use tokio::{io::AsyncWrite, sync::oneshot};

const WAIT: Duration = Duration::from_secs(20);
const FIRST_FILE: usize = 9;

type StreamFuture<T> = Pin<Box<dyn std::future::Future<Output = T> + Send>>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Moment {
    /// The receiver did not answer the request yet.
    Request,
    /// The first bytes of a large file arrived.
    Middle,
    /// Every byte arrived, and the receiver is still writing the second file.
    OneFileMissing,
    /// Every file is saved, and the sender has no confirmation yet.
    EverythingSaved,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Event {
    SenderCancels,
    ReceiverCancels,
    BothCancel,
    /// Up to version 0.3.0, the sender stops waiting for the receipt and gives no code.
    OldSenderCancels,
    /// The sender leaves without a word about a cancellation.
    ConnectionDrops,
}

#[derive(Debug, PartialEq, Eq)]
enum Shown {
    Complete,
    Cancelled,
    CancelledByPeer,
    Failed(String),
}

impl Shown {
    fn from_result<T>(result: Result<T, TransferStreamError>) -> Self {
        match result {
            Ok(_) => Self::Complete,
            Err(error) if error.is::<TransferCancelled>() => Self::Cancelled,
            Err(error) if is_remote_transfer_cancellation(error.as_ref()) => Self::CancelledByPeer,
            Err(error) => Self::Failed(error.to_string()),
        }
    }
}

trait Link: Clone + Send + Sync + 'static {
    type Send: TransferSendStream + 'static;
    type Receive: TransferReceiveStream + 'static;
    /// The local network uses one connection for each transfer and closes it at the end.
    const ONE_TRANSFER: bool;

    fn open(&self) -> StreamFuture<(Self::Send, Self::Receive)>;
    fn accept(&self) -> StreamFuture<(Self::Send, Self::Receive)>;
    fn close(&self, code: u32, reason: &'static [u8]);
}

impl Link for quinn::Connection {
    type Send = quinn::SendStream;
    type Receive = quinn::RecvStream;
    const ONE_TRANSFER: bool = true;

    fn open(&self) -> StreamFuture<(Self::Send, Self::Receive)> {
        let connection = self.clone();
        Box::pin(async move { connection.open_bi().await.unwrap() })
    }
    fn accept(&self) -> StreamFuture<(Self::Send, Self::Receive)> {
        let connection = self.clone();
        Box::pin(async move { connection.accept_bi().await.unwrap() })
    }
    fn close(&self, code: u32, reason: &'static [u8]) {
        self.close(code.into(), reason);
    }
}

impl Link for iroh::endpoint::Connection {
    type Send = iroh::endpoint::SendStream;
    type Receive = iroh::endpoint::RecvStream;
    const ONE_TRANSFER: bool = false;

    fn open(&self) -> StreamFuture<(Self::Send, Self::Receive)> {
        let connection = self.clone();
        Box::pin(async move { connection.open_bi().await.unwrap() })
    }
    fn accept(&self) -> StreamFuture<(Self::Send, Self::Receive)> {
        let connection = self.clone();
        Box::pin(async move { connection.accept_bi().await.unwrap() })
    }
    fn close(&self, code: u32, reason: &'static [u8]) {
        self.close(code.into(), reason);
    }
}

/// Tells when the other device has every byte and the end of the stream.
struct WatchedSend<S> {
    inner: S,
    delivered: Option<std_mpsc::Sender<()>>,
}

impl<S: AsyncWrite + Unpin> AsyncWrite for WatchedSend<S> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.inner).poll_write(context, bytes)
    }
    fn poll_flush(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(context)
    }
    fn poll_shutdown(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(context)
    }
}

impl<S: TransferSendStream> TransferSendStream for WatchedSend<S> {
    fn finish_transfer(&mut self) -> Result<(), TransferStreamError> {
        self.inner.finish_transfer()?;
        let acknowledged = self.inner.stopped_transfer();
        if let Some(delivered) = self.delivered.take() {
            tokio::spawn(async move {
                if matches!(acknowledged.await, Ok(None)) {
                    let _ = delivered.send(());
                }
            });
        }
        Ok(())
    }
    fn stopped_transfer(&self) -> StreamFuture<Result<Option<u64>, TransferStreamError>> {
        self.inner.stopped_transfer()
    }
    fn reset_transfer(&mut self, code: u32) {
        self.inner.reset_transfer(code);
    }
}

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("dukto-late-cancel-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(path.join("received")).unwrap();
        Self(path)
    }
    fn received(&self) -> PathBuf {
        self.0.join("received")
    }
    fn received_names(&self) -> Vec<String> {
        let mut names: Vec<_> = std::fs::read_dir(self.received())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn identity() -> DeviceIdentity {
    DeviceIdentity {
        device_id: "late-cancel-sender".into(),
        display_name: "Late cancel".into(),
        hostname: "localhost".into(),
        platform: "test".into(),
    }
}

fn signal() -> (oneshot::Sender<()>, impl std::future::Future<Output = ()>) {
    let (sender, receiver) = oneshot::channel();
    (sender, async move {
        if receiver.await.is_err() {
            std::future::pending::<()>().await;
        }
    })
}

/// Runs one transfer and returns what the sender shows, what the receiver shows, and the files.
async fn run<L: Link>(
    sender_link: &L,
    receiver_link: &L,
    moment: Moment,
    event: Event,
) -> (Shown, Shown, Vec<String>) {
    let directory = TempDir::new();
    let second_size = match moment {
        Moment::Request | Moment::Middle => 16 * 1024 * 1024,
        // Fits in the window of the stream, so it arrives while the receiver is held.
        Moment::OneFileMissing | Moment::EverythingSaved => 512 * 1024,
    };
    let files = [("first.bin", FIRST_FILE), ("second.bin", second_size)].map(|(name, size)| {
        let path = directory.0.join(name);
        std::fs::write(&path, vec![0x5A; size]).unwrap();
        path
    });
    let total = (FIRST_FILE + second_size) as u64;

    let (cancel_sender, sender_cancelled) = signal();
    let (cancel_receiver, receiver_cancelled) = signal();
    let (delivered, wait_delivered) = std_mpsc::channel();
    let (signalled, wait_signalled) = std_mpsc::channel();

    let dropping = sender_link.clone();
    let mut act = Some(move || {
        if matches!(moment, Moment::OneFileMissing | Moment::EverythingSaved) {
            wait_delivered
                .recv_timeout(WAIT)
                .expect("the last byte was not acknowledged");
        }
        let sender_acts = event != Event::ReceiverCancels;
        match event {
            Event::ConnectionDrops => dropping.close(1, b"gone"),
            Event::SenderCancels | Event::OldSenderCancels | Event::BothCancel => {
                cancel_sender.send(()).unwrap()
            }
            Event::ReceiverCancels => {}
        }
        // Goes on only when something from the sender got here.
        if sender_acts && matches!(moment, Moment::OneFileMissing | Moment::EverythingSaved) {
            wait_signalled
                .recv_timeout(WAIT)
                .expect("the sender said nothing");
        }
        if matches!(event, Event::ReceiverCancels | Event::BothCancel) {
            cancel_receiver.send(()).unwrap();
        } else {
            // Dropping it means that this device never cancels.
            drop(cancel_receiver);
        }
    });
    let mut act_on_request = None;
    if moment == Moment::Request {
        act_on_request = act.take();
    }

    let link = receiver_link.clone();
    let destination = directory.received();
    let receiving = tokio::spawn(async move {
        let (mut send, mut receive) = link.accept().await;
        let mut noise = handshake_responder(&mut send, &mut receive).await.unwrap();
        let stopped = send.stopped_transfer();
        tokio::spawn(async move {
            let _ = stopped.await;
            let _ = signalled.send(());
        });
        let result = receive_transfer_with_cancellation(
            &mut send,
            &mut receive,
            &mut noise,
            &destination,
            move |_, mut peer_cancelled| async move {
                let Some(act) = act_on_request else {
                    return true;
                };
                act();
                let _ = peer_cancelled.wait_for(|cancelled| *cancelled).await;
                false
            },
            move |progress: &TransferProgress| {
                let completed = progress
                    .item_progress
                    .as_ref()
                    .is_some_and(|item| item.completed);
                let reached = match moment {
                    Moment::Request => false,
                    Moment::Middle | Moment::OneFileMissing => {
                        progress.bytes_sent > FIRST_FILE as u64
                    }
                    Moment::EverythingSaved => completed && progress.bytes_sent == total,
                };
                if reached {
                    if let Some(act) = act.take() {
                        tokio::task::block_in_place(act);
                    }
                }
            },
            receiver_cancelled,
        )
        .await;
        let shown = Shown::from_result(result);
        // The command line closes like this after any result, so the sender must know before it.
        if L::ONE_TRANSFER && shown == Shown::Cancelled {
            link.close(0, b"done");
        }
        shown
    });

    let (send, mut receive) = sender_link.open().await;
    let mut send = WatchedSend {
        inner: send,
        delivered: Some(delivered),
    };
    let mut noise = handshake_initiator(&mut send, &mut receive).await.unwrap();
    let ignore = |_: &TransferProgress| {};
    let sent = if event == Event::OldSenderCancels {
        let sender = identity();
        let sending = send_transfer(
            &mut send,
            &mut receive,
            &mut noise,
            &files,
            "late-cancel",
            &sender,
            ignore,
        );
        tokio::select! {
            result = sending => result,
            () = sender_cancelled => Err(TransferCancelled.into()),
        }
    } else {
        send_transfer_with_cancellation(
            &mut send,
            &mut receive,
            &mut noise,
            &files,
            "late-cancel",
            &identity(),
            CancellableSendCallbacks {
                cancelled: sender_cancelled,
                on_progress: ignore,
                on_accepted: || {},
            },
        )
        .await
    };
    let sender = Shown::from_result(sent);
    if L::ONE_TRANSFER && sender == Shown::Cancelled {
        sender_link.close(TRANSFER_CANCEL_CLOSE_CODE, TRANSFER_CANCEL_CLOSE_REASON);
    }
    drop((send, receive));
    let receiver = tokio::time::timeout(WAIT, receiving)
        .await
        .expect("the receiver did not end")
        .unwrap();
    (sender, receiver, directory.received_names())
}

/// The connection of an internet session has to work for the next transfer.
async fn assert_ready_for_another<L: Link>(sender_link: &L, receiver_link: &L) {
    let directory = TempDir::new();
    let file = directory.0.join("next.bin");
    std::fs::write(&file, b"next").unwrap();
    let (link, destination) = (receiver_link.clone(), directory.received());
    let receiving = tokio::spawn(async move {
        let (mut send, mut receive) = link.accept().await;
        let mut noise = handshake_responder(&mut send, &mut receive).await.unwrap();
        receive_transfer_with_cancellation(
            &mut send,
            &mut receive,
            &mut noise,
            &destination,
            |_, _| async { true },
            |_| {},
            std::future::pending(),
        )
        .await
        .map(|receipt| receipt.bytes_received)
        .map_err(|error| error.to_string())
    });
    let (mut send, mut receive) = sender_link.open().await;
    let mut noise = handshake_initiator(&mut send, &mut receive).await.unwrap();
    let sent = send_transfer_with_cancellation(
        &mut send,
        &mut receive,
        &mut noise,
        &[file],
        "next",
        &identity(),
        CancellableSendCallbacks {
            cancelled: std::future::pending(),
            on_progress: |_: &TransferProgress| {},
            on_accepted: || {},
        },
    )
    .await
    .map_err(|error| error.to_string());
    assert_eq!(sent, Ok(4));
    assert_eq!(receiving.await.unwrap(), Ok(4));
    assert_eq!(directory.received_names(), ["next.bin"]);
}

async fn internet_endpoint(relay_map: Option<RelayMap>) -> Endpoint {
    let builder = Endpoint::builder(presets::Minimal).alpns(vec![DUKTO_INTERNET_ALPN.to_vec()]);
    let builder = match relay_map {
        Some(relay_map) => builder
            .clear_ip_transports()
            .relay_mode(RelayMode::Custom(relay_map))
            .ca_tls_config(CaTlsConfig::insecure_skip_verify()),
        None => builder
            .clear_relay_transports()
            .clear_ip_transports()
            .bind_addr("127.0.0.1:0")
            .unwrap(),
    };
    builder.bind().await.unwrap()
}

/// What the sender and the receiver show, and the files that the receiver has.
type Expected<'a> = (&'a (Shown, Shown), &'a [&'a str]);

/// Runs the case on the two internet routes and on the local network. All three show the same.
async fn check(moment: Moment, event: Event, expected: (Shown, Shown), files: &[&str]) {
    check_routes(moment, event, (&expected, files), (&expected, files)).await;
}

async fn check_routes(
    moment: Moment,
    event: Event,
    internet: Expected<'_>,
    local_network: Expected<'_>,
) {
    let mut observed = Vec::new();
    let reusable = event != Event::ConnectionDrops;

    let relay = run_relay_server().await.expect("disposable relay");
    for (route, relay_map) in [
        ("internet, direct", None),
        ("internet, relay", Some(relay.0.clone())),
    ] {
        let server = internet_endpoint(relay_map.clone()).await;
        let client = internet_endpoint(relay_map.clone()).await;
        let mut address = server.addr();
        if relay_map.is_some() {
            server.online().await;
            client.online().await;
            address = EndpointAddr::from_parts(
                server.id(),
                server
                    .addr()
                    .addrs
                    .into_iter()
                    .filter(|address| matches!(address, TransportAddr::Relay(_))),
            );
        }
        let (outgoing, incoming) =
            tokio::join!(client.connect(address, DUKTO_INTERNET_ALPN), async {
                server.accept().await.unwrap().await.unwrap()
            });
        let outgoing = outgoing.unwrap();
        observed.push((route, run(&outgoing, &incoming, moment, event).await));
        if reusable {
            assert_ready_for_another(&outgoing, &incoming).await;
        }
        client.close().await;
        server.close().await;
    }

    let server = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
    let client = create_endpoint("127.0.0.1:0".parse().unwrap()).unwrap();
    let address = server.local_addr().unwrap();
    let (outgoing, incoming) = tokio::join!(
        async { client.connect(address, "localhost").unwrap().await.unwrap() },
        async { server.accept().await.unwrap().await.unwrap() }
    );
    observed.push((
        "local network",
        run(&outgoing, &incoming, moment, event).await,
    ));

    for (route, (sender, receiver, _)) in &observed {
        println!("{moment:?} | {event:?} | {route} | sender {sender:?} | receiver {receiver:?}");
    }
    for (route, (sender, receiver, names)) in &observed {
        let case = format!("{moment:?}, {event:?}, {route}");
        let (expected, files) = if *route == "local network" {
            local_network
        } else {
            internet
        };
        if event == Event::ConnectionDrops {
            assert!(matches!(sender, Shown::Failed(_)), "{case}: {sender:?}");
            assert!(matches!(receiver, Shown::Failed(_)), "{case}: {receiver:?}");
        } else {
            assert_eq!((sender, receiver), (&expected.0, &expected.1), "{case}");
        }
        if event == Event::ConnectionDrops {
            // What already arrived can still be saved.
            let known = |name: &String| ["first.bin", "second.bin"].contains(&name.as_str());
            assert!(names.iter().all(known), "{case}: {names:?}");
        } else {
            assert_eq!(names, files, "{case}");
        }
    }
}

const FAILED: (Shown, Shown) = (Shown::Failed(String::new()), Shown::Failed(String::new()));

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sender_cancels_before_the_answer() {
    let expected = (Shown::Cancelled, Shown::CancelledByPeer);
    check(Moment::Request, Event::SenderCancels, expected, &[]).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn receiver_cancels_before_the_answer() {
    let expected = (Shown::CancelledByPeer, Shown::Cancelled);
    check(Moment::Request, Event::ReceiverCancels, expected, &[]).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sender_cancels_in_the_middle() {
    let expected = (Shown::Cancelled, Shown::CancelledByPeer);
    check(
        Moment::Middle,
        Event::SenderCancels,
        expected,
        &["first.bin"],
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn receiver_cancels_in_the_middle() {
    let expected = (Shown::CancelledByPeer, Shown::Cancelled);
    check(
        Moment::Middle,
        Event::ReceiverCancels,
        expected,
        &["first.bin"],
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sender_cancels_after_the_last_byte_with_a_file_missing() {
    let expected = (Shown::Cancelled, Shown::CancelledByPeer);
    let files = ["first.bin"];
    check(
        Moment::OneFileMissing,
        Event::SenderCancels,
        expected,
        &files,
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn receiver_cancels_after_the_last_byte_with_a_file_missing() {
    let expected = (Shown::CancelledByPeer, Shown::Cancelled);
    let files = ["first.bin"];
    check(
        Moment::OneFileMissing,
        Event::ReceiverCancels,
        expected,
        &files,
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn sender_cancels_after_every_file_is_saved() {
    let expected = (Shown::Cancelled, Shown::Complete);
    let files = ["first.bin", "second.bin"];
    check(
        Moment::EverythingSaved,
        Event::SenderCancels,
        expected,
        &files,
    )
    .await;
}

/// Over the internet, an older sender only stops waiting, so the rest is still saved. On the local
/// network, it closes the connection with the cancellation code.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn older_sender_cancels_after_the_last_byte_with_a_file_missing() {
    check_routes(
        Moment::OneFileMissing,
        Event::OldSenderCancels,
        (
            &(Shown::Cancelled, Shown::Complete),
            &["first.bin", "second.bin"],
        ),
        (&(Shown::Cancelled, Shown::CancelledByPeer), &["first.bin"]),
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn older_sender_cancels_after_every_file_is_saved() {
    let expected = (Shown::Cancelled, Shown::Complete);
    let files = ["first.bin", "second.bin"];
    check(
        Moment::EverythingSaved,
        Event::OldSenderCancels,
        expected,
        &files,
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn receiver_cancels_after_every_file_is_saved() {
    let expected = (Shown::Complete, Shown::Complete);
    let files = ["first.bin", "second.bin"];
    check(
        Moment::EverythingSaved,
        Event::ReceiverCancels,
        expected,
        &files,
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn both_cancel_after_the_last_byte() {
    // The cancellation of the sender arrives first.
    let expected = (Shown::Cancelled, Shown::CancelledByPeer);
    let files = ["first.bin"];
    check(Moment::OneFileMissing, Event::BothCancel, expected, &files).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn lost_connection_after_every_file_is_saved_is_still_a_failure() {
    let files = ["first.bin", "second.bin"];
    check(
        Moment::EverythingSaved,
        Event::ConnectionDrops,
        FAILED,
        &files,
    )
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn lost_connection_with_a_file_missing_is_still_a_failure() {
    let files = ["first.bin"];
    check(
        Moment::OneFileMissing,
        Event::ConnectionDrops,
        FAILED,
        &files,
    )
    .await;
}
