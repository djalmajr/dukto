use futures_util::FutureExt;
use snow::TransportState;
use std::{collections::HashSet, future::Future, path::Path, sync::OnceLock, time::Duration};
use tokio::io::AsyncWriteExt;
use tokio::sync::watch;

use crate::crypto::noise::{
    is_remote_transfer_cancellation, recv_framed, send_framed, RemoteTransferCancelled,
    TransferCancelled,
};
use crate::protocol::framing::decode_packet_header;
use crate::protocol::types::*;
use crate::transfer::channel::{TransferReceiveStream, TransferSendStream};
use crate::transfer::fs::resolve_conflict;
use crate::transfer::partial_file::create_partial_file;
use crate::transfer::progress::ProgressTracker;
use crate::transfer::safe_destination::resolve_safe_destination_path;

/// How long a cancelled sender has to answer, before the receiver tells it in the other way.
const STOP_ANSWER_LIMIT: Duration = Duration::from_secs(1);

#[derive(Debug, thiserror::Error)]
#[error("Transfer rejected")]
pub struct TransferRejected;

pub fn is_transfer_rejected(error: &(dyn std::error::Error + 'static)) -> bool {
    let mut current = Some(error);
    while let Some(error) = current {
        if error.is::<TransferRejected>() {
            return true;
        }
        current = error.source();
    }
    false
}

/// Result of a completed transfer.
#[derive(Debug, serde::Serialize)]
pub struct ReceiveResult {
    pub transfer_id: String,
    pub items_received: u32,
    pub bytes_received: u64,
}

/// Receive a transfer (single or multi-item) over an established Noise-encrypted QUIC session.
pub async fn receive_transfer<S, R>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    destination_dir: &Path,
    auto_accept: bool,
) -> Result<ReceiveResult, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
{
    receive_transfer_with_accept(
        send,
        recv,
        noise,
        destination_dir,
        |_| async move { auto_accept },
        |_| {},
    )
    .await
}

/// Shared CLI/desktop receiver: approval and progress belong to the caller.
pub async fn receive_transfer_with_accept<S, R, F, Fut, P>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    destination_dir: &Path,
    approve: F,
    on_progress: P,
) -> Result<ReceiveResult, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
    F: FnOnce(TransferHeader) -> Fut,
    Fut: std::future::Future<Output = bool>,
    P: FnMut(&TransferProgress),
{
    receive_transfer_inner(
        send,
        recv,
        noise,
        destination_dir,
        move |header, _| approve(header),
        on_progress,
        |_| {},
    )
    .await
}

/// `on_saved` runs once, as soon as every file is in its place.
async fn receive_transfer_inner<S, R, F, Fut, P, D>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    destination_dir: &Path,
    approve: F,
    mut on_progress: P,
    on_saved: D,
) -> Result<ReceiveResult, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
    F: FnOnce(TransferHeader, watch::Receiver<bool>) -> Fut,
    Fut: std::future::Future<Output = bool>,
    P: FnMut(&TransferProgress),
    D: FnOnce(ReceiveResult),
{
    // 1. Receive TransferHeader
    let data = recv_encrypted(recv, noise).await?;
    let (ptype, payload) = decode_packet_header(&data)?;
    if ptype != PacketType::TransferHeader {
        return Err(format!("Expected TransferHeader, got {:?}", ptype).into());
    }
    let header: TransferHeader = serde_json::from_slice(payload)?;
    let mut progress = ProgressTracker::new(&header)?;
    if header
        .sender
        .as_ref()
        .is_some_and(|sender| sender.device_id != header.sender_device_id)
    {
        return Err("Sender identity does not match sender_device_id".into());
    }
    let (peer_cancelled, peer_cancel_receiver) = watch::channel(false);
    let approval = approve(header.clone(), peer_cancel_receiver);
    tokio::pin!(approval);
    let mut watch_peer_reset = true;
    let accepted = loop {
        tokio::select! {
            biased;
            accepted = &mut approval => break accepted,
            reset = recv.received_reset_transfer(), if watch_peer_reset => {
                match reset {
                    Ok(Some(code)) if code == u64::from(TRANSFER_CANCEL_CLOSE_CODE) => {
                        peer_cancelled.send_replace(true);
                        // Give approval adapters time to remove their pending request before
                        // the caller sends the reliable reverse-stream acknowledgement.
                        let _ = tokio::time::timeout(
                            std::time::Duration::from_secs(2),
                            &mut approval,
                        ).await;
                        return Err(Box::new(RemoteTransferCancelled));
                    }
                    Ok(Some(code)) => return Err(format!("Transfer stream reset with code {code}").into()),
                    Ok(None) | Err(_) => watch_peer_reset = false,
                }
            }
        }
    };
    if *peer_cancelled.borrow() {
        return Err(Box::new(RemoteTransferCancelled));
    }

    // 2. Send AcceptReject
    let response = AcceptRejectResponse {
        accepted,
        destination_dir: Some(destination_dir.to_string_lossy().to_string()),
    };
    send_encrypted_json(send, noise, PacketType::AcceptReject, &response).await?;
    tracing::info!(transfer_id = %header.transfer_id, accepted, "Transfer decision queued on QUIC stream");

    if !accepted {
        send.finish_transfer()?;
        let _ =
            tokio::time::timeout(std::time::Duration::from_secs(5), send.stopped_transfer()).await;
        return Err(Box::new(TransferRejected));
    }

    tokio::fs::create_dir_all(destination_dir).await?;

    // 3. Receive items
    let mut items_received: u32 = 0;
    let mut bytes_received: u64 = 0;
    let mut on_saved = Some(on_saved);
    let mut cleaned_folders = HashSet::new();
    on_progress(&progress.initial());

    loop {
        let data = recv_encrypted(recv, noise).await?;
        let (ptype, payload) = decode_packet_header(&data)?;

        match ptype {
            PacketType::ItemMetadata => {
                if items_received >= header.item_count {
                    return Err("Received more items than advertised".into());
                }
                let item: ItemMetadata = serde_json::from_slice(payload)?;

                // Validate, sanitize and resolve each parent beneath the selected root.
                let rel_path = item.relative_path.as_deref().unwrap_or(&item.name);
                let dest_path = resolve_safe_destination_path(destination_dir, rel_path).await?;
                on_progress(&progress.begin_entry(&item, bytes_received)?);

                match item.kind {
                    ItemKind::Directory => {
                        let final_path = resolve_conflict(&dest_path);
                        tokio::fs::create_dir_all(&final_path).await?;
                        items_received += 1;
                    }
                    ItemKind::File => {
                        let mut partial_file = create_partial_file(&dest_path).await?;
                        if cleaned_folders.insert(dest_path.parent().map(Path::to_path_buf)) {
                            partial_file.remove_abandoned_neighbors().await;
                        }

                        receive_item_chunks(
                            recv,
                            noise,
                            partial_file.file_mut(),
                            item.size_bytes,
                            &mut bytes_received,
                            &header,
                            &mut |bytes_received| {
                                on_progress(&progress.snapshot(bytes_received, false));
                            },
                        )
                        .await?;

                        progress.saved_as(&partial_file.commit_to(&dest_path).await?);
                        items_received += 1;
                    }
                }
                if items_received == header.item_count && bytes_received == header.total_size {
                    if let Some(on_saved) = on_saved.take() {
                        on_saved(ReceiveResult {
                            transfer_id: header.transfer_id.clone(),
                            items_received,
                            bytes_received,
                        });
                    }
                }
                on_progress(&progress.finish_entry(bytes_received)?);
            }
            PacketType::Success => {
                break;
            }
            PacketType::TransferError => {
                let msg = String::from_utf8_lossy(payload);
                return Err(format!("Transfer error: {}", msg).into());
            }
            other => {
                return Err(format!("Unexpected packet type: {:?}", other).into());
            }
        }
    }

    if items_received != header.item_count || bytes_received != header.total_size {
        return Err("Received item count or byte count does not match transfer header".into());
    }
    let receipt = TransferReceipt {
        transfer_id: header.transfer_id.clone(),
        items_received,
        bytes_received,
    };
    send_encrypted_json(send, noise, PacketType::Success, &receipt).await?;
    send.finish_transfer()?;
    // Keep the response alive until delivered; the sender can close after reading it.
    let _ = tokio::time::timeout(std::time::Duration::from_secs(5), send.stopped_transfer()).await;
    Ok(ReceiveResult {
        transfer_id: header.transfer_id,
        items_received,
        bytes_received,
    })
}

/// Receive a transfer while handling local cancellation and reliable peer reset/stop signals.
pub async fn receive_transfer_with_cancellation<S, R, F, Fut, P, C>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    destination_dir: &Path,
    approve: F,
    on_progress: P,
    cancelled: C,
) -> Result<ReceiveResult, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
    F: FnOnce(TransferHeader, watch::Receiver<bool>) -> Fut,
    Fut: std::future::Future<Output = bool>,
    P: FnMut(&TransferProgress),
    C: Future<Output = ()>,
{
    receive_cancellable_transfer(
        send,
        recv,
        noise,
        destination_dir,
        approve,
        on_progress,
        cancelled,
        || {},
    )
    .await
}

/// Like `receive_transfer_with_cancellation`, and calls `on_saved` once every file is in its
/// place. From then on, a cancellation no longer changes the result.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn receive_cancellable_transfer<S, R, F, Fut, P, C, D>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    destination_dir: &Path,
    approve: F,
    on_progress: P,
    cancelled: C,
    on_saved: D,
) -> Result<ReceiveResult, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
    F: FnOnce(TransferHeader, watch::Receiver<bool>) -> Fut,
    Fut: std::future::Future<Output = bool>,
    P: FnMut(&TransferProgress),
    C: Future<Output = ()>,
    D: FnOnce(),
{
    enum Outcome<T> {
        Complete(T),
        LocalCancellation,
        PeerCancelled,
    }

    let saved = OnceLock::new();
    let outcome = {
        let peer_stopped = send.stopped_transfer();
        tokio::pin!(peer_stopped);
        let receive = receive_transfer_inner(
            send,
            recv,
            noise,
            destination_dir,
            approve,
            on_progress,
            |result| {
                let _ = saved.set(result);
                on_saved();
            },
        );
        tokio::pin!(receive);
        tokio::pin!(cancelled);
        let mut watch_peer_stop = true;
        let mut watch_cancelled = true;

        loop {
            tokio::select! {
                biased;
                result = &mut receive => break Outcome::Complete(result),
                stopped = &mut peer_stopped, if watch_peer_stop => {
                    watch_peer_stop = false;
                    let peer_cancelled = match stopped {
                        Ok(code) => code == Some(u64::from(TRANSFER_CANCEL_CLOSE_CODE)),
                        Err(error) => is_remote_transfer_cancellation(error.as_ref()),
                    };
                    if peer_cancelled {
                        break Outcome::PeerCancelled;
                    }
                }
                _ = &mut cancelled, if watch_cancelled => {
                    watch_cancelled = false;
                    // With every file saved, the transfer goes on until the sender has the receipt.
                    if saved.get().is_none() {
                        break Outcome::LocalCancellation;
                    }
                }
            }
        }
    };

    let error = match outcome {
        Outcome::Complete(Ok(receipt)) => return Ok(receipt),
        Outcome::Complete(Err(error)) => error,
        Outcome::PeerCancelled => Box::new(RemoteTransferCancelled),
        Outcome::LocalCancellation => {
            recv.stop_transfer(TRANSFER_CANCEL_CLOSE_CODE);
            // A sender that is still sending answers the stop. After its last byte it no longer
            // hears one. It waits for the receipt, so it hears a reset of the stream that carries it.
            let answer = tokio::time::timeout(STOP_ANSWER_LIMIT, send.stopped_transfer()).await;
            if answer.is_err() {
                send.reset_transfer(TRANSFER_CANCEL_CLOSE_CODE);
                wait_for_reset_delivery(send).await;
            }
            return Err(Box::new(TransferCancelled));
        }
    };
    if is_remote_transfer_cancellation(error.as_ref()) {
        // A reset from the sender is acknowledged on our send half. A stop
        // from the sender is answered by stopping the corresponding receive half.
        send.reset_transfer(TRANSFER_CANCEL_CLOSE_CODE);
        recv.stop_transfer(TRANSFER_CANCEL_CLOSE_CODE);
        return saved
            .into_inner()
            .ok_or_else(|| Box::new(RemoteTransferCancelled) as _);
    }
    // Up to version 0.3.0, a sender that cancels after its last byte stops waiting for the receipt
    // without the cancellation code. A lost connection gives an error here instead of a code.
    let sender_left_the_stream =
        matches!(send.stopped_transfer().now_or_never(), Some(Ok(Some(_))));
    match saved.into_inner() {
        Some(receipt) if sender_left_the_stream => Ok(receipt),
        _ => Err(error),
    }
}

/// Keep the connection until the other device has the reset, for a caller that closes it next.
async fn wait_for_reset_delivery<S: TransferSendStream>(send: &mut S) {
    let _ = tokio::time::timeout(Duration::from_secs(3), async move {
        // QUIC forgets the stream when the reset is acknowledged, but wakes nobody.
        while send.stopped_transfer().now_or_never().is_none() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await;
}

/// Receive binary chunks for a single file item, reading exactly `expected_bytes`.
async fn receive_item_chunks<R, P>(
    recv: &mut R,
    noise: &mut TransportState,
    file: &mut tokio::fs::File,
    expected_bytes: u64,
    total_bytes: &mut u64,
    header: &TransferHeader,
    on_progress: &mut P,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>>
where
    R: TransferReceiveStream,
    P: FnMut(u64),
{
    let mut item_bytes: u64 = 0;

    while item_bytes < expected_bytes {
        let data = recv_encrypted(recv, noise).await?;
        let (ptype, payload) = decode_packet_header(&data)?;

        match ptype {
            PacketType::Binary => {
                if payload.is_empty()
                    || payload.len() as u64 > expected_bytes - item_bytes
                    || payload.len() as u64 > header.total_size.saturating_sub(*total_bytes)
                {
                    return Err("Binary chunk exceeds advertised size or is empty".into());
                }
                file.write_all(payload).await?;
                item_bytes += payload.len() as u64;
                *total_bytes += payload.len() as u64;
                on_progress(*total_bytes);
            }
            other => {
                return Err(format!("Expected Binary chunk, got {:?}", other).into());
            }
        }
    }

    Ok(())
}

/// Backward-compatible wrapper for single-file receive.
pub async fn receive_file<S, R>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    destination_dir: &Path,
    auto_accept: bool,
) -> Result<(String, u64), Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
{
    let result = receive_transfer(send, recv, noise, destination_dir, auto_accept).await?;
    // For backward compat, return a generic name
    Ok(("transfer".into(), result.bytes_received))
}

/// Send an encrypted JSON packet.
async fn send_encrypted_json<S, T>(
    send: &mut S,
    noise: &mut TransportState,
    ptype: PacketType,
    value: &T,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    T: serde::Serialize,
{
    let json = serde_json::to_vec(value)?;
    let mut plaintext = Vec::with_capacity(1 + json.len());
    plaintext.push(ptype as u8);
    plaintext.extend_from_slice(&json);
    let mut encrypted = vec![0u8; plaintext.len() + 64];
    let len = noise.write_message(&plaintext, &mut encrypted)?;
    send_framed(send, &encrypted[..len]).await?;
    Ok(())
}

/// Receive and decrypt a packet.
async fn recv_encrypted<R>(
    recv: &mut R,
    noise: &mut TransportState,
) -> Result<Vec<u8>, Box<dyn std::error::Error + Send + Sync>>
where
    R: TransferReceiveStream,
{
    let encrypted = recv_framed(recv).await?;
    let mut decrypted = vec![0u8; encrypted.len() + 128];
    let len = noise.read_message(&encrypted, &mut decrypted)?;
    decrypted.truncate(len);
    Ok(decrypted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::noise::{
        close_for_transfer_cancellation, handshake_initiator, handshake_responder,
    };
    use crate::state::device::DeviceIdentity;
    use crate::transfer::quic::create_endpoint;
    use crate::transfer::sender::{
        send_transfer_full, send_transfer_with_cancellation, CancellableSendCallbacks,
    };
    use std::io::Read;
    use std::net::SocketAddr;
    use tokio::sync::oneshot;

    fn temp_dir() -> std::path::PathBuf {
        let directory =
            std::env::temp_dir().join(format!("dukto-receive-cancel-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        directory
    }

    /// The receiver confirms only after the last file is on the disk, which takes long on a slow one.
    #[tokio::test(flavor = "multi_thread")]
    async fn the_sender_waits_while_the_last_file_is_written_to_a_slow_disk() {
        let directory = temp_dir();
        let source = directory.join("source.bin");
        let destination = directory.join("received");
        std::fs::write(&source, b"last file").unwrap();

        let server = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let address = server.local_addr().unwrap();
        let receiver_destination = destination.clone();
        let receiver = tokio::spawn(async move {
            let connection = server.accept().await.unwrap().await.unwrap();
            let (mut send, mut recv) = connection.accept_bi().await.unwrap();
            let mut noise = handshake_responder(&mut send, &mut recv).await.unwrap();
            receive_transfer_with_accept(
                &mut send,
                &mut recv,
                &mut noise,
                &receiver_destination,
                |_| async { true },
                |progress| {
                    if progress
                        .item_progress
                        .as_ref()
                        .is_some_and(|item| item.completed)
                    {
                        std::thread::sleep(std::time::Duration::from_secs(33));
                    }
                },
            )
            .await
            .is_ok()
        });

        let client = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let connection = client.connect(address, "localhost").unwrap().await.unwrap();
        let (mut send, mut recv) = connection.open_bi().await.unwrap();
        let mut noise = handshake_initiator(&mut send, &mut recv).await.unwrap();
        let identity = DeviceIdentity {
            device_id: "slow-disk-test-sender".into(),
            display_name: "Slow disk test".into(),
            hostname: "localhost".into(),
            platform: "test".into(),
        };
        let sent = send_transfer_full(
            &mut send,
            &mut recv,
            &mut noise,
            &[source],
            "slow-disk",
            &identity,
            |_| {},
            || {},
        )
        .await;

        assert_eq!(sent.map_err(|error| error.to_string()), Ok(9));
        assert!(receiver.await.unwrap());
        client.close(0u32.into(), b"test complete");
        tokio::fs::remove_dir_all(directory).await.unwrap();
    }

    /// Every byte arrived, and the receiver did not confirm yet. Returns the error of the sender.
    async fn end_while_the_sender_waits_for_the_receipt(receiver_leaves: bool) -> String {
        let directory = temp_dir();
        let source = directory.join("source.bin");
        let destination = directory.join("received");
        std::fs::write(&source, b"last file").unwrap();

        let server = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let address = server.local_addr().unwrap();
        let (written_sender, written) = oneshot::channel();
        let receiver = tokio::spawn(async move {
            let connection = server.accept().await.unwrap().await.unwrap();
            let (mut send, mut recv) = connection.accept_bi().await.unwrap();
            let mut noise = handshake_responder(&mut send, &mut recv).await.unwrap();
            let mut written_sender = Some(written_sender);
            let _ = receive_transfer_with_accept(
                &mut send,
                &mut recv,
                &mut noise,
                &destination,
                |_| async { true },
                |progress| {
                    if !progress
                        .item_progress
                        .as_ref()
                        .is_some_and(|item| item.completed)
                    {
                        return;
                    }
                    if receiver_leaves {
                        connection.close(1u32.into(), b"gone");
                    } else if let Some(written) = written_sender.take() {
                        let _ = written.send(());
                        std::thread::sleep(std::time::Duration::from_secs(5));
                    }
                },
            )
            .await;
        });

        let client = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let connection = client.connect(address, "localhost").unwrap().await.unwrap();
        let (mut send, mut recv) = connection.open_bi().await.unwrap();
        let mut noise = handshake_initiator(&mut send, &mut recv).await.unwrap();
        let identity = DeviceIdentity {
            device_id: "receipt-test-sender".into(),
            display_name: "Receipt test".into(),
            hostname: "localhost".into(),
            platform: "test".into(),
        };
        let error = tokio::time::timeout(
            std::time::Duration::from_secs(10),
            send_transfer_with_cancellation(
                &mut send,
                &mut recv,
                &mut noise,
                &[source],
                "receipt",
                &identity,
                CancellableSendCallbacks {
                    cancelled: async move {
                        if written.await.is_err() {
                            std::future::pending::<()>().await;
                        }
                    },
                    on_progress: |_: &_| {},
                    on_accepted: || {},
                },
            ),
        )
        .await
        .expect("the sender should not wait without an end")
        .unwrap_err()
        .to_string();
        client.close(0u32.into(), b"test complete");
        receiver.await.unwrap();
        tokio::fs::remove_dir_all(directory).await.unwrap();
        error
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_wait_for_the_receipt_ends_when_the_receiver_is_gone() {
        let error = end_while_the_sender_waits_for_the_receipt(true).await;
        assert!(!error.to_lowercase().contains("cancelled"), "{error}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_wait_for_the_receipt_ends_when_the_sender_cancels() {
        let error = end_while_the_sender_waits_for_the_receipt(false).await;
        assert!(error.to_lowercase().contains("cancelled"), "{error}");
    }

    #[tokio::test]
    async fn large_file_roundtrip_confirms_every_byte_after_acceptance() {
        const FILE_SIZE: usize = 64 * 1024 * 1024;
        const BLOCK_SIZE: usize = 64 * 1024;

        let directory = temp_dir();
        let source = directory.join("large-source.bin");
        let destination = directory.join("received");
        let mut source_file = tokio::fs::File::create(&source).await.unwrap();
        let mut block = vec![0u8; BLOCK_SIZE];
        for index in 0..(FILE_SIZE / BLOCK_SIZE) {
            for (offset, byte) in block.iter_mut().enumerate() {
                *byte = (index.wrapping_mul(37).wrapping_add(offset * 13) % 251) as u8;
            }
            source_file.write_all(&block).await.unwrap();
        }
        source_file.flush().await.unwrap();
        drop(source_file);

        let server = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let address = server.local_addr().unwrap();
        let receiver_destination = destination.clone();
        let receiver = tokio::spawn(async move {
            let connection = server.accept().await.unwrap().await.unwrap();
            let (mut send, mut recv) = connection.accept_bi().await.unwrap();
            let mut noise = handshake_responder(&mut send, &mut recv).await.unwrap();
            let mut receiver_progress = 0;
            let result = receive_transfer_with_accept(
                &mut send,
                &mut recv,
                &mut noise,
                &receiver_destination,
                |_| async { true },
                |progress| receiver_progress = progress.bytes_sent,
            )
            .await;
            (result, receiver_progress)
        });

        let client = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let connection = client.connect(address, "localhost").unwrap().await.unwrap();
        let (mut send, mut recv) = connection.open_bi().await.unwrap();
        let mut noise = handshake_initiator(&mut send, &mut recv).await.unwrap();
        let identity = DeviceIdentity {
            device_id: "large-file-test-sender".into(),
            display_name: "Large file test".into(),
            hostname: "localhost".into(),
            platform: "test".into(),
        };
        let mut accepted = false;
        let mut sender_progress = 0;
        let bytes_sent = tokio::time::timeout(
            std::time::Duration::from_secs(90),
            send_transfer_full(
                &mut send,
                &mut recv,
                &mut noise,
                std::slice::from_ref(&source),
                "large-file-roundtrip",
                &identity,
                |progress| sender_progress = progress.bytes_sent,
                || accepted = true,
            ),
        )
        .await
        .expect("large transfer timed out")
        .expect("sender should receive the final receipt");
        let (received, receiver_progress) = receiver.await.unwrap();
        let received = received.unwrap();

        assert!(accepted);
        assert_eq!(bytes_sent, FILE_SIZE as u64);
        assert_eq!(sender_progress, FILE_SIZE as u64);
        assert_eq!(receiver_progress, FILE_SIZE as u64);
        assert_eq!(received.bytes_received, FILE_SIZE as u64);
        assert_eq!(received.items_received, 1);

        let mut expected = std::fs::File::open(&source).unwrap();
        let mut actual = std::fs::File::open(destination.join("large-source.bin")).unwrap();
        let mut expected_block = vec![0u8; BLOCK_SIZE];
        let mut actual_block = vec![0u8; BLOCK_SIZE];
        loop {
            let expected_len = expected.read(&mut expected_block).unwrap();
            let actual_len = actual.read(&mut actual_block).unwrap();
            assert_eq!(actual_len, expected_len);
            if expected_len == 0 {
                break;
            }
            assert_eq!(&actual_block[..actual_len], &expected_block[..expected_len]);
        }

        client.close(0u32.into(), b"test complete");
        tokio::fs::remove_dir_all(directory).await.unwrap();
    }

    async fn interrupt_after_first_chunk(cancel: bool) -> (String, std::path::PathBuf) {
        let destination = temp_dir();
        let existing = destination.join("payload.bin");
        tokio::fs::write(&existing, b"preserve this existing file")
            .await
            .unwrap();

        let server = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let address = server.local_addr().unwrap();
        let receive_destination = destination.clone();
        let (progress_tx, progress_rx) = oneshot::channel();
        let receiver = tokio::spawn(async move {
            let connection = server.accept().await.unwrap().await.unwrap();
            let (mut send, mut recv) = connection.accept_bi().await.unwrap();
            let mut noise = handshake_responder(&mut send, &mut recv).await.unwrap();
            let mut progress_tx = Some(progress_tx);
            let result = receive_transfer_with_accept(
                &mut send,
                &mut recv,
                &mut noise,
                &receive_destination,
                |_| async { true },
                |progress| {
                    if progress.bytes_sent > 0 {
                        if let Some(progress_tx) = progress_tx.take() {
                            let _ = progress_tx.send(());
                        }
                    }
                },
            )
            .await;
            result
        });

        let client = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let connection = client.connect(address, "localhost").unwrap().await.unwrap();
        let (mut send, mut recv) = connection.open_bi().await.unwrap();
        let mut noise = handshake_initiator(&mut send, &mut recv).await.unwrap();

        let header = TransferHeader {
            transfer_id: "interrupted-transfer".into(),
            sender_device_id: "test-sender".into(),
            sender: None,
            item_count: 1,
            total_size: 1024 * 1024,
            selected_items: Vec::new(),
        };
        send_encrypted_json(&mut send, &mut noise, PacketType::TransferHeader, &header)
            .await
            .unwrap();
        let response = recv_encrypted(&mut recv, &mut noise).await.unwrap();
        assert_eq!(
            decode_packet_header(&response).unwrap().0,
            PacketType::AcceptReject
        );

        let metadata = ItemMetadata {
            item_id: "partial-file".into(),
            kind: ItemKind::File,
            name: "payload.bin".into(),
            relative_path: Some("payload.bin".into()),
            size_bytes: header.total_size,
            modified_at: None,
        };
        send_encrypted_json(&mut send, &mut noise, PacketType::ItemMetadata, &metadata)
            .await
            .unwrap();

        let payload = vec![b'X'; 32 * 1024];
        let mut plaintext = Vec::with_capacity(payload.len() + 1);
        plaintext.push(PacketType::Binary as u8);
        plaintext.extend_from_slice(&payload);
        let mut encrypted = vec![0; plaintext.len() + 64];
        let encrypted_len = noise.write_message(&plaintext, &mut encrypted).unwrap();
        send_framed(&mut send, &encrypted[..encrypted_len])
            .await
            .unwrap();

        tokio::time::timeout(std::time::Duration::from_secs(5), progress_rx)
            .await
            .unwrap()
            .unwrap();
        if cancel {
            close_for_transfer_cancellation(&connection);
        } else {
            connection.close(0xD0171u32.into(), b"test connection drop");
        }

        let error = tokio::time::timeout(std::time::Duration::from_secs(5), receiver)
            .await
            .unwrap()
            .unwrap()
            .unwrap_err()
            .to_string();
        client.close(0u32.into(), b"test complete");
        (error, destination)
    }

    #[tokio::test]
    async fn sender_cancellation_while_waiting_for_approval_is_typed_and_acknowledged() {
        let destination = temp_dir();
        let receive_destination = destination.clone();
        let server = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let address = server.local_addr().unwrap();
        let (approval_started_tx, approval_started_rx) = oneshot::channel();
        let (receiver_result_tx, receiver_result_rx) = oneshot::channel();
        let (receiver_release_tx, receiver_release_rx) = oneshot::channel();
        let receiver = tokio::spawn(async move {
            let connection = server.accept().await.unwrap().await.unwrap();
            let (mut send, mut recv) = connection.accept_bi().await.unwrap();
            let mut noise = handshake_responder(&mut send, &mut recv).await.unwrap();
            let result = receive_transfer_with_cancellation(
                &mut send,
                &mut recv,
                &mut noise,
                &receive_destination,
                move |_, mut peer_cancelled| async move {
                    let _ = approval_started_tx.send(());
                    while !*peer_cancelled.borrow() {
                        if peer_cancelled.changed().await.is_err() {
                            break;
                        }
                    }
                    false
                },
                |_| {},
                std::future::pending(),
            )
            .await
            .map_err(|error| error.to_string());
            let _ = receiver_result_tx.send(result);
            let _ = receiver_release_rx.await;
        });

        let client = create_endpoint("127.0.0.1:0".parse::<SocketAddr>().unwrap()).unwrap();
        let connection = client.connect(address, "localhost").unwrap().await.unwrap();
        let (mut send, mut recv) = connection.open_bi().await.unwrap();
        let mut noise = handshake_initiator(&mut send, &mut recv).await.unwrap();
        let header = TransferHeader {
            transfer_id: "cancel-during-approval".into(),
            sender_device_id: "test-sender".into(),
            sender: None,
            item_count: 1,
            total_size: 1,
            selected_items: Vec::new(),
        };
        send_encrypted_json(&mut send, &mut noise, PacketType::TransferHeader, &header)
            .await
            .unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(2), approval_started_rx)
            .await
            .unwrap()
            .unwrap();

        let cancellation_code = TRANSFER_CANCEL_CLOSE_CODE.into();
        send.reset(cancellation_code).unwrap();
        let mut byte = [0u8; 1];
        let acknowledgement =
            tokio::time::timeout(std::time::Duration::from_secs(3), recv.read(&mut byte))
                .await
                .expect("receiver should acknowledge the reset on the reverse stream");
        assert!(
            matches!(
                acknowledgement,
                Err(quinn::ReadError::Reset(code)) if code == cancellation_code
            ),
            "expected cancellation reset acknowledgement, got {acknowledgement:?}"
        );

        let error = tokio::time::timeout(std::time::Duration::from_secs(3), receiver_result_rx)
            .await
            .unwrap()
            .unwrap()
            .unwrap_err();
        assert_eq!(error, "Transfer cancelled by the remote peer");
        assert_eq!(std::fs::read_dir(&destination).unwrap().count(), 0);
        let _ = receiver_release_tx.send(());
        receiver.await.unwrap();
        client.close(0u32.into(), b"test complete");
        std::fs::remove_dir_all(destination).unwrap();
    }

    #[tokio::test]
    async fn remote_cancellation_discards_only_the_incomplete_file() {
        // Mutation captured: publishing before the final chunk leaves a completed-looking truncated file.
        let (error, destination) = interrupt_after_first_chunk(true).await;

        assert!(
            error.contains("Transfer cancelled by the remote peer"),
            "{error}"
        );
        assert!(!error.contains("connection lost"), "{error}");
        assert_eq!(
            tokio::fs::read(destination.join("payload.bin"))
                .await
                .unwrap(),
            b"preserve this existing file"
        );
        let entries: Vec<_> = std::fs::read_dir(&destination)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(entries, vec![std::ffi::OsString::from("payload.bin")]);
        tokio::fs::remove_dir_all(destination).await.unwrap();
    }

    #[tokio::test]
    async fn ordinary_connection_loss_is_not_misreported_as_cancellation() {
        // Mutation captured: treating every remote QUIC close as cancellation hides network failures.
        let (error, destination) = interrupt_after_first_chunk(false).await;

        assert!(error.to_lowercase().contains("connection lost"), "{error}");
        assert!(!error.contains("Transfer cancelled"), "{error}");
        assert_eq!(
            tokio::fs::read(destination.join("payload.bin"))
                .await
                .unwrap(),
            b"preserve this existing file"
        );
        assert_eq!(std::fs::read_dir(&destination).unwrap().count(), 1);
        tokio::fs::remove_dir_all(destination).await.unwrap();
    }
}
