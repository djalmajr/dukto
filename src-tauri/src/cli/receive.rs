use std::future::Future;
use std::io::{BufRead, IsTerminal, Write};
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use dukto_lib::crypto::noise::handshake_responder;
use dukto_lib::discovery::mdns::{DiscoveryHandle, MdnsDiscovery};
use dukto_lib::discovery::types::PROTOCOL_VERSION;
use dukto_lib::protocol::types::{TransferHeader, REQUEST_TIMEOUT};
use dukto_lib::state::device::DeviceIdentity;
use dukto_lib::transfer::quic::create_endpoint;
use dukto_lib::transfer::receiver::receive_transfer_with_cancellation;
use serde_json::json;
use tokio::sync::{oneshot, watch};
use tokio::task::JoinSet;

use super::{emit, Error, Shutdown};

pub struct ReceiveOptions {
    pub accept: bool,
    pub destination: PathBuf,
    pub json: bool,
    pub once: bool,
    pub port: u16,
    pub timeout: Duration,
}

struct ApprovalRequest {
    header: TransferHeader,
    response: oneshot::Sender<bool>,
}

/// A single terminal reader keeps concurrent approvals associated with their printed request.
fn approval_queue() -> mpsc::Sender<ApprovalRequest> {
    let (sender, receiver) = mpsc::channel::<ApprovalRequest>();
    std::thread::spawn(move || {
        read_approvals(receiver, std::io::stdin().lock(), std::io::stderr());
    });
    sender
}

fn read_approvals(
    receiver: mpsc::Receiver<ApprovalRequest>,
    mut input: impl BufRead,
    mut output: impl Write,
) {
    for request in receiver {
        if request.response.is_closed() {
            continue;
        }
        let _ = write!(
            output,
            "Accept transfer {}: {} items ({} bytes) from {}? [y/N] ",
            request.header.transfer_id,
            request.header.item_count,
            request.header.total_size,
            request
                .header
                .sender
                .as_ref()
                .map(|sender| format!("{}@{}", sender.display_name, sender.hostname))
                .unwrap_or_else(|| request.header.sender_device_id.clone())
        );
        let _ = output.flush();
        let mut line = String::new();
        let approved = input.read_line(&mut line).is_ok()
            && matches!(line.trim().to_ascii_lowercase().as_str(), "y" | "yes");
        if request.response.send(approved).is_err() {
            let _ = writeln!(
                output,
                "That transfer is no longer pending; response ignored."
            );
        }
    }
}

/// An unanswered request is rejected, as in the app. Returns nothing at the limit.
async fn wait_for_answer(
    decision: oneshot::Receiver<bool>,
    sender_gone: impl Future<Output = ()>,
    limit: Duration,
) -> Option<bool> {
    tokio::select! {
        _ = sender_gone => Some(false),
        accepted = decision => Some(accepted.unwrap_or(false)),
        _ = tokio::time::sleep(limit) => None,
    }
}

/// The terminal still waits for the answer to this request, and asks about the next one only
/// after a line is typed.
fn no_answer_message(transfer_id: &str, once: bool) -> String {
    let next = if once {
        ""
    } else {
        " Press Enter to see the next request."
    };
    let seconds = REQUEST_TIMEOUT.as_secs();
    format!("No answer in {seconds} seconds. Transfer {transfer_id} was rejected.{next}")
}

#[derive(Clone)]
struct Receiver {
    approval: Option<mpsc::Sender<ApprovalRequest>>,
    destination: PathBuf,
    json: bool,
    once: bool,
    timeout: Duration,
    cancellation: watch::Receiver<bool>,
}

impl Receiver {
    async fn receive(&self, incoming: quinn::Incoming) -> Result<(), Error> {
        let address = incoming.remote_address();
        let mut transfer_id = None;
        let result = tokio::time::timeout(self.timeout, async {
            let conn = incoming.await?;
            let (mut send, mut recv) = conn.accept_bi().await?;
            let mut noise = handshake_responder(&mut send, &mut recv).await?;
            let mut last_progress = Instant::now();
            let result = receive_transfer_with_cancellation(
                &mut send,
                &mut recv,
                &mut noise,
                &self.destination,
                |header, peer_cancelled| {
                    transfer_id = Some(header.transfer_id.clone());
                    emit(self.json, "incoming", json!(header));
                    let approval = self.approval.clone();
                    let approval_connection = conn.clone();
                    let once = self.once;
                    let id = header.transfer_id.clone();
                    async move {
                        let Some(queue) = approval else {
                            return true;
                        };
                        let (response, decision) = oneshot::channel();
                        if queue.send(ApprovalRequest { header, response }).is_err() {
                            return false;
                        }
                        let sender_gone = async {
                            tokio::select! {
                                _ = super::wait_for_cancel(peer_cancelled) => {}
                                _ = approval_connection.closed() => {}
                            }
                        };
                        let answer = wait_for_answer(decision, sender_gone, REQUEST_TIMEOUT).await;
                        if answer.is_none() {
                            eprintln!("\n{}", no_answer_message(&id, once));
                        }
                        answer.unwrap_or(false)
                    }
                },
                |progress| {
                    if last_progress.elapsed() >= Duration::from_secs(1) {
                        emit(self.json, "progress", json!(progress));
                        last_progress = Instant::now();
                    }
                },
                super::wait_for_cancel(self.cancellation.clone()),
            )
            .await;
            conn.close(0u32.into(), b"done");
            result
        })
        .await
        .unwrap_or_else(|_| Err("Receive timed out".into()));
        match result {
            Ok(receipt) => {
                emit(self.json, "received", json!(receipt));
                Ok(())
            }
            Err(error) => {
                emit(
                    self.json,
                    "receive_error",
                    json!({
                        "transfer_id": transfer_id,
                        "address": address.to_string(),
                        "message": error.to_string(),
                    }),
                );
                Err(error)
            }
        }
    }
}

pub async fn run(
    options: ReceiveOptions,
    device: &DeviceIdentity,
    shutdown: &Shutdown,
) -> Result<(), Error> {
    if !options.accept && !std::io::stdin().is_terminal() {
        return Err("Interactive approval requires a terminal; use --accept explicitly for automated receiving".into());
    }
    std::fs::create_dir_all(&options.destination)?;
    let destination = std::fs::canonicalize(&options.destination)?;
    let endpoint =
        create_endpoint(format!("0.0.0.0:{}", options.port).parse()?).map_err(|e| e.to_string())?;
    shutdown.register(&endpoint);
    let (discovery, _) =
        MdnsDiscovery::new(device, endpoint.local_addr()?.port()).map_err(|e| e.to_string())?;
    let _discovery = DiscoveryHandle::new(discovery);
    emit(
        options.json,
        "listening",
        json!({
            "device": device,
            "port": endpoint.local_addr()?.port(),
            "destination": destination,
            "protocol_version": PROTOCOL_VERSION,
        }),
    );
    let receiver = Receiver {
        approval: if options.accept {
            None
        } else {
            Some(approval_queue())
        },
        destination,
        json: options.json,
        once: options.once,
        timeout: options.timeout,
        cancellation: shutdown.cancellation_receiver(),
    };
    let mut transfers = JoinSet::new();
    let cancellation = shutdown.cancellation_receiver();
    loop {
        tokio::select! {
            biased;
            _ = super::wait_for_cancel(cancellation.clone()) => {
                let drain_deadline = tokio::time::Instant::now() + Duration::from_secs(5);
                while !transfers.is_empty() {
                    tokio::select! {
                        result = transfers.join_next() => {
                            if let Some(Err(error)) = result {
                                emit(options.json, "receive_error", json!({"message": error.to_string()}));
                            }
                        }
                        _ = tokio::time::sleep_until(drain_deadline) => break,
                    }
                }
                endpoint.close(
                    dukto_lib::protocol::types::TRANSFER_CANCEL_CLOSE_CODE.into(),
                    dukto_lib::protocol::types::TRANSFER_CANCEL_CLOSE_REASON,
                );
                let _ = tokio::time::timeout(Duration::from_secs(1), endpoint.wait_idle()).await;
                return Err("Transfer cancelled".into());
            }
            incoming = endpoint.accept() => {
                let incoming = incoming.ok_or("Listener closed")?;
                if options.once {
                    let result = receiver.receive(incoming).await;
                    endpoint.close(0u32.into(), b"shutdown");
                    endpoint.wait_idle().await;
                    return result;
                }
                let receiver = receiver.clone();
                transfers.spawn(async move { receiver.receive(incoming).await });
            }
            Some(result) = transfers.join_next(), if !transfers.is_empty() => {
                if let Err(error) = result {
                    emit(options.json, "receive_error", json!({"message": error.to_string()}));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queued_approvals_keep_responses_with_their_transfer_and_skip_expired_requests() {
        let (sender, receiver) = mpsc::channel();
        let mut decisions = Vec::new();
        for id in ["expired", "first", "second"] {
            let (response, decision) = oneshot::channel();
            sender
                .send(ApprovalRequest {
                    header: TransferHeader {
                        transfer_id: id.into(),
                        sender_device_id: "peer".into(),
                        sender: None,
                        item_count: 1,
                        total_size: 512,
                        selected_items: Vec::new(),
                    },
                    response,
                })
                .unwrap();
            if id != "expired" {
                decisions.push(decision);
            }
        }
        drop(sender);
        let mut output = Vec::new();
        read_approvals(receiver, std::io::Cursor::new(b"yes\nno\n"), &mut output);
        let mut responses = decisions.into_iter();
        assert!(responses.next().unwrap().blocking_recv().unwrap());
        assert!(!responses.next().unwrap().blocking_recv().unwrap());
        let prompts = String::from_utf8(output).unwrap();
        assert!(!prompts.contains("expired"));
        assert!(prompts.find("first").unwrap() < prompts.find("second").unwrap());
    }

    #[tokio::test]
    async fn a_request_without_an_answer_is_rejected_at_the_limit() {
        // Mutation captured: without the limit, the request waits for the whole --timeout.
        let limit = Duration::from_millis(50);
        let (response, decision) = oneshot::channel();
        let answer = wait_for_answer(decision, std::future::pending(), limit);
        let accepted = tokio::time::timeout(Duration::from_secs(10), answer)
            .await
            .expect("the limit did not end the request");
        assert_eq!(accepted, None);
        assert!(response.is_closed());
    }

    #[tokio::test]
    async fn an_answer_or_the_end_of_the_sender_comes_before_the_limit() {
        let limit = Duration::from_secs(60);
        for accepted in [true, false] {
            let (response, decision) = oneshot::channel();
            response.send(accepted).unwrap();
            let answer = wait_for_answer(decision, std::future::pending(), limit).await;
            assert_eq!(answer, Some(accepted));
        }
        let (_response, decision) = oneshot::channel();
        let answer = wait_for_answer(decision, async {}, limit).await;
        assert_eq!(answer, Some(false));
    }

    #[test]
    fn the_message_at_the_limit_says_how_to_go_on() {
        // Mutation captured: without the hint, the next question stays hidden and nobody knows.
        let message = no_answer_message("transfer-a", false);
        assert!(message.contains("transfer-a") && message.contains("Press Enter"));
        // The command ends after one transfer, so there is no next request.
        assert!(!no_answer_message("transfer-a", true).contains("Press Enter"));
    }
}
