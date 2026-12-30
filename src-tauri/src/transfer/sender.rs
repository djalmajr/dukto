use snow::TransportState;
use std::{
    future::Future,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use tokio::io::AsyncReadExt;

use crate::crypto::noise::{
    is_remote_transfer_cancellation, recv_framed, send_framed, RemoteTransferCancelled,
    TransferCancelled,
};
use crate::protocol::framing::decode_packet_header;
use crate::protocol::types::*;
use crate::state::device::DeviceIdentity;
use crate::transfer::channel::{TransferReceiveStream, TransferSendStream};
use crate::transfer::fs::{walk_directory, WalkItem};
use crate::transfer::progress::ProgressTracker;
use crate::transfer::receiver::TransferRejected;
use crate::transfer::source::{content_source, open_source};

// Noise max message is 65535. Keep chunks under the limit with overhead.
const CHUNK_SIZE: usize = 32 * 1024; // 32 KB

/// The selected paths held no file or folder to send. Not a transfer.
#[derive(Debug, thiserror::Error)]
#[error("No transferable items selected")]
pub struct NoTransferableItems;

/// A selected path could not be read. The message is unchanged; the source
/// keeps the `io` kind for the usage totals.
#[derive(Debug, thiserror::Error)]
#[error("Selected transfer input could not be read: {source}")]
pub struct InputReadError {
    #[source]
    pub source: std::io::Error,
}

/// The peer answered with a different packet than expected.
#[derive(Debug, thiserror::Error)]
#[error("Expected AcceptReject, got {got:?}")]
pub struct ExpectedPacketError {
    pub got: PacketType,
}

/// The peer did not confirm the transfer with a Success packet.
#[derive(Debug, thiserror::Error)]
#[error("Receiver did not confirm completion: {got:?}")]
pub struct CompletionMismatch {
    pub got: PacketType,
}

/// The receipt did not match what was sent.
#[derive(Debug, thiserror::Error)]
#[error("Receiver acknowledgement does not match the transfer")]
pub struct ReceiptMismatch;

/// Local cancellation, progress, and acceptance callbacks for one sender operation.
pub struct CancellableSendCallbacks<C, F, A = fn()> {
    pub cancelled: C,
    pub on_progress: F,
    pub on_accepted: A,
}

/// Send one or more files/folders over an established Noise-encrypted QUIC session.
/// `inputs` can be files or directories; directories are walked recursively.
/// `on_progress` is called after each chunk with a `TransferProgress` snapshot.
/// Returns total bytes sent.
pub async fn send_transfer<S, R, F>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    inputs: &[PathBuf],
    transfer_id: &str,
    sender: &DeviceIdentity,
    on_progress: F,
) -> Result<u64, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
    F: FnMut(&TransferProgress),
{
    send_transfer_full(
        send,
        recv,
        noise,
        inputs,
        transfer_id,
        sender,
        on_progress,
        || {},
    )
    .await
}

/// Send one or more files/folders over an established Noise-encrypted QUIC session,
/// invoking `on_accepted` when the receiver confirms acceptance before item transmission begins.
#[allow(clippy::too_many_arguments)]
pub async fn send_transfer_full<S, R, F, A>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    inputs: &[PathBuf],
    transfer_id: &str,
    sender: &DeviceIdentity,
    on_progress: F,
    on_accepted: A,
) -> Result<u64, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
    F: FnMut(&TransferProgress),
    A: FnOnce(),
{
    send_transfer_inner(
        send,
        recv,
        noise,
        inputs,
        transfer_id,
        sender,
        on_progress,
        on_accepted,
        &AtomicBool::new(false),
    )
    .await
}

/// `finished` becomes true once this side has nothing more to send.
#[allow(clippy::too_many_arguments)]
async fn send_transfer_inner<S, R, F, A>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    inputs: &[PathBuf],
    transfer_id: &str,
    sender: &DeviceIdentity,
    mut on_progress: F,
    on_accepted: A,
    finished: &AtomicBool,
) -> Result<u64, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
    F: FnMut(&TransferProgress),
    A: FnOnce(),
{
    // 1. Build flat item list from all inputs
    let (items, selected_items) = collect_selected_items(inputs)?;
    if items.is_empty() {
        return Err(Box::new(NoTransferableItems));
    }
    let item_count = items.len() as u32;
    let total_size: u64 = items.iter().map(|i| i.size).sum();

    // 2. Send TransferHeader
    let header = TransferHeader {
        transfer_id: transfer_id.to_string(),
        sender_device_id: sender.device_id.clone(),
        sender: Some(sender.clone()),
        item_count,
        total_size,
        selected_items,
    };
    let mut wire_header = header.clone();
    // Leave room for Noise framing. Very large manifests use legacy per-entry discovery.
    if serde_json::to_vec(&wire_header)?.len() > 60_000 {
        wire_header.selected_items.clear();
    }
    send_encrypted_json(send, noise, PacketType::TransferHeader, &wire_header).await?;

    // 3. Wait for AcceptReject
    let response_data = recv_encrypted(recv, noise).await?;
    let (ptype, payload) = decode_packet_header(&response_data)?;
    if ptype != PacketType::AcceptReject {
        return Err(Box::new(ExpectedPacketError { got: ptype }));
    }
    let response: AcceptRejectResponse = serde_json::from_slice(payload)?;
    tracing::info!(
        transfer_id,
        accepted = response.accepted,
        "Transfer decision received from peer"
    );
    if !response.accepted {
        return Err(Box::new(TransferRejected));
    }

    on_accepted();
    let mut progress = ProgressTracker::new(&header)?;
    on_progress(&progress.initial());

    // 4. Send items sequentially
    let mut total_sent: u64 = 0;

    for item in &items {
        let item_meta = ItemMetadata {
            item_id: uuid::Uuid::new_v4().to_string(),
            kind: item.kind.clone(),
            name: item
                .absolute_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
                .to_string(),
            relative_path: Some(item.relative_path.clone()),
            size_bytes: item.size,
            modified_at: std::fs::metadata(&item.absolute_path)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs()),
        };
        send_encrypted_json(send, noise, PacketType::ItemMetadata, &item_meta).await?;
        on_progress(&progress.begin_entry(&item_meta, total_sent)?);

        // Only send binary data for files
        if item.kind == ItemKind::File {
            let mut file = open_source(&item.absolute_path).await?;
            let mut buf = vec![0u8; CHUNK_SIZE];

            loop {
                let n = file.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                send_encrypted_raw(send, noise, PacketType::Binary, &buf[..n]).await?;
                total_sent += n as u64;

                on_progress(&progress.snapshot(total_sent, false));
            }
        }
        on_progress(&progress.finish_entry(total_sent)?);
    }

    // 5. Send Success
    send_encrypted_raw(send, noise, PacketType::Success, &[]).await?;
    send.finish_transfer()?;
    finished.store(true, Ordering::Relaxed);

    // Do not report success or close QUIC while payloads are still in flight.
    // The receiver confirms after the last file is on its disk, which can take minutes on a slow one.
    // There is no time limit here, because the connection itself fails when the receiver is gone.
    let data = recv_encrypted(recv, noise).await?;
    let (ptype, payload) = decode_packet_header(&data)?;
    if ptype != PacketType::Success {
        return Err(Box::new(CompletionMismatch { got: ptype }));
    }
    let receipt: TransferReceipt = serde_json::from_slice(payload)?;
    if receipt.transfer_id != transfer_id
        || receipt.items_received != item_count
        || receipt.bytes_received != total_sent
    {
        return Err(Box::new(ReceiptMismatch));
    }

    Ok(total_sent)
}

/// Send a transfer while handling both local cancellation and the peer's reliable
/// QUIC stream cancellation signal. The reverse stream carries the acknowledgement
/// when this side cancels before its last byte, and the cancellation itself after it.
pub async fn send_transfer_with_cancellation<S, R, F, C, A>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    inputs: &[PathBuf],
    transfer_id: &str,
    sender: &DeviceIdentity,
    callbacks: CancellableSendCallbacks<C, F, A>,
) -> Result<u64, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
    F: FnMut(&TransferProgress),
    C: Future<Output = ()>,
    A: FnOnce(),
{
    let CancellableSendCallbacks {
        cancelled,
        on_progress,
        on_accepted,
    } = callbacks;

    enum Outcome<T> {
        Complete(T),
        LocalCancellation,
        PeerStopped(u64),
    }

    let finished = AtomicBool::new(false);
    let outcome = {
        let peer_stopped = send.stopped_transfer();
        tokio::pin!(peer_stopped);
        let transfer = send_transfer_inner(
            send,
            recv,
            noise,
            inputs,
            transfer_id,
            sender,
            on_progress,
            on_accepted,
            &finished,
        );
        tokio::pin!(transfer);
        tokio::pin!(cancelled);
        let mut watch_peer_stop = true;

        loop {
            tokio::select! {
                biased;
                result = &mut transfer => break Outcome::Complete(result),
                stopped = &mut peer_stopped, if watch_peer_stop => {
                    match stopped {
                        Ok(Some(code)) => break Outcome::PeerStopped(code),
                        Ok(None) | Err(_) => watch_peer_stop = false,
                    }
                },
                _ = &mut cancelled => break Outcome::LocalCancellation,
            }
        }
    };

    match outcome {
        Outcome::Complete(Ok(bytes)) => Ok(bytes),
        Outcome::Complete(Err(error)) if is_remote_transfer_cancellation(error.as_ref()) => {
            // The peer reset the inbound stream or stopped this outbound stream.
            // Send both available stream signals so either case is acknowledged.
            send.reset_transfer(crate::protocol::types::TRANSFER_CANCEL_CLOSE_CODE);
            recv.stop_transfer(crate::protocol::types::TRANSFER_CANCEL_CLOSE_CODE);
            Err(Box::new(RemoteTransferCancelled))
        }
        Outcome::Complete(Err(error)) => Err(error),
        Outcome::PeerStopped(code)
            if code == u64::from(crate::protocol::types::TRANSFER_CANCEL_CLOSE_CODE) =>
        {
            recv.stop_transfer(crate::protocol::types::TRANSFER_CANCEL_CLOSE_CODE);
            Err(Box::new(RemoteTransferCancelled))
        }
        Outcome::PeerStopped(code) => {
            Err(format!("Peer stopped the transfer stream ({code})").into())
        }
        Outcome::LocalCancellation => {
            send.reset_transfer(crate::protocol::types::TRANSFER_CANCEL_CLOSE_CODE);
            if !finished.load(Ordering::Relaxed) {
                let _ = tokio::time::timeout(
                    std::time::Duration::from_secs(3),
                    recv.received_reset_transfer(),
                )
                .await;
            }
            // After the last byte, the receiver may never see the reset. It still has to write its
            // receipt, so stopping the reverse stream reaches it.
            recv.stop_transfer(crate::protocol::types::TRANSFER_CANCEL_CLOSE_CODE);
            Err(Box::new(TransferCancelled))
        }
    }
}

/// Convenience wrapper for sending a single file (backward compatible).
pub async fn send_file<S, R, F>(
    send: &mut S,
    recv: &mut R,
    noise: &mut TransportState,
    file_path: &Path,
    transfer_id: &str,
    sender: &DeviceIdentity,
    on_progress: F,
) -> Result<u64, Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
    R: TransferReceiveStream,
    F: FnMut(&TransferProgress),
{
    send_transfer(
        send,
        recv,
        noise,
        &[file_path.to_path_buf()],
        transfer_id,
        sender,
        on_progress,
    )
    .await
}

/// Collect all items from inputs (files and directories).
fn collect_selected_items(
    inputs: &[PathBuf],
) -> Result<(Vec<WalkItem>, Vec<TransferItemDescriptor>), Box<dyn std::error::Error + Send + Sync>>
{
    let mut entries = Vec::new();
    let mut selected = Vec::new();
    for input in inputs {
        let items = collect_items(std::slice::from_ref(input))?;
        if items.is_empty() {
            continue;
        }
        selected.push(TransferItemDescriptor {
            item_id: uuid::Uuid::new_v4().to_string(),
            name: input
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            kind: if input.is_dir() {
                ItemKind::Directory
            } else {
                ItemKind::File
            },
            size_bytes: items.iter().map(|item| item.size).sum(),
            item_count: u32::try_from(items.len())?,
        });
        entries.extend(items);
    }
    Ok((entries, selected))
}

fn collect_items(
    inputs: &[PathBuf],
) -> Result<Vec<WalkItem>, Box<dyn std::error::Error + Send + Sync>> {
    let mut all_items = Vec::new();

    for input in inputs {
        if let Some(source) = content_source(input) {
            all_items.push(WalkItem {
                absolute_path: input.clone(),
                relative_path: input
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or("unknown")
                    .to_string(),
                kind: ItemKind::File,
                size: source.size,
            });
            continue;
        }

        let metadata = std::fs::metadata(input).map_err(|error| {
            Box::new(InputReadError { source: error }) as Box<dyn std::error::Error + Send + Sync>
        })?;

        if metadata.is_file() {
            let name = input
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
                .to_string();
            all_items.push(WalkItem {
                absolute_path: input.clone(),
                relative_path: name,
                kind: ItemKind::File,
                size: metadata.len(),
            });
        } else if metadata.is_dir() {
            let walked = walk_directory(input)?;
            let dir_name = input
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("folder");

            // Prefix relative paths with the directory name
            for mut item in walked {
                if item.relative_path == "." {
                    item.relative_path = dir_name.to_string();
                } else {
                    item.relative_path = format!("{}/{}", dir_name, item.relative_path);
                }
                all_items.push(item);
            }
        }
    }

    Ok(all_items)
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
    send_encrypted_raw(send, noise, ptype, &json).await
}

/// Send an encrypted raw packet.
async fn send_encrypted_raw<S>(
    send: &mut S,
    noise: &mut TransportState,
    ptype: PacketType,
    payload: &[u8],
) -> Result<(), Box<dyn std::error::Error + Send + Sync>>
where
    S: TransferSendStream,
{
    let mut plaintext = Vec::with_capacity(1 + payload.len());
    plaintext.push(ptype as u8);
    plaintext.extend_from_slice(payload);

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
    use super::collect_items;

    #[test]
    fn input_errors_do_not_echo_selected_paths() {
        let sentinel = "private-filename-sentinel";
        let path = std::env::temp_dir().join(sentinel);
        let error = collect_items(&[path]).unwrap_err().to_string();

        assert!(!error.contains(sentinel));
        assert!(error.starts_with("Selected transfer input could not be read:"));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn staged_android_documents_keep_names_sizes_and_folder_layout() {
        // Mutation captured: treating staged documents as ordinary symlinks drops them from
        // folders and reports single files as missing.
        use std::os::unix::fs::symlink;

        let root = std::env::temp_dir().join(format!("dukto-staged-{}", uuid::Uuid::new_v4()));
        let folder = root.join("Trip");
        std::fs::create_dir_all(folder.join("empty")).unwrap();
        std::fs::create_dir_all(folder.join("day 1")).unwrap();
        symlink(
            "dukto-content:5:content://docs/1",
            folder.join("day 1/a.pdf"),
        )
        .unwrap();
        symlink("/etc/hosts", folder.join("outside")).unwrap();
        let single = root.join("photo.jpg");
        symlink("dukto-content:9:content://media/2", &single).unwrap();

        let items = collect_items(&[folder, single]).unwrap();
        let summary: Vec<_> = items
            .iter()
            .map(|item| (item.relative_path.as_str(), item.size))
            .collect();

        assert_eq!(
            summary,
            [("Trip/day 1/a.pdf", 5), ("Trip/empty", 0), ("photo.jpg", 9)]
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}
