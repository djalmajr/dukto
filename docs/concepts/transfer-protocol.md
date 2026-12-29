# Transfer Protocol

Dukto sends file data over a QUIC stream and establishes a Noise session before application messages are exchanged. LAN sessions use Quinn; the experimental internet path adapts transport-authenticated iroh streams to the same transfer protocol. The protocol is sequential per transfer and requires receiver approval before file data flows.

## Connection Lifecycle

```mermaid
sequenceDiagram
  participant S as Sender
  participant R as Receiver

  S->>R: QUIC connection (UDP port 4242 by default)
  S->>R: Noise session handshake
  Note over S,R: Encrypted session established

  S->>R: TransferHeader (item count, total size)
  R-->>S: Accept or Reject

  loop For each item
    S->>R: ItemMetadata (name, relative path, size, type)
    S->>R: Binary chunks
  end

  S->>R: Completion packet
  R-->>S: Completion receipt (transfer ID, item count, bytes written)
  Note over S,R: Sender reports success after validating the receipt
```

The receiver first shows the sender and transfer summary, then asks for approval. File data is sent only after approval. The receiver publishes each file only after its full contents have arrived.

## Packet Framing

Application messages use a four-byte little-endian length prefix, followed by a one-byte packet type and its payload. Metadata is encoded as JSON; file chunks contain raw bytes. Messages are encrypted within the Noise session.

## Sending Files

The sender expands input folders into files with relative paths that preserve the directory structure. Empty directories are sent as metadata. Files are streamed in chunks; the receiver validates relative paths and stages each file in its destination directory.

After a staged file is completely received, the receiver flushes and syncs it, then publishes it with an atomic no-replace operation. If a name conflicts, it chooses an available numbered name. A failure or cancellation removes the incomplete staging file. A process that ends suddenly cannot do that, so each accepted transfer also looks once in every folder where it saves a file, before it writes the first one. It removes regular files named `.dukto-partial-` plus a UUID that have not changed for more than one hour by the clock of that disk. It does not look in other folders. If this cleanup fails, Dukto logs the error and the transfer continues. If it takes more than one second, it continues in the background. Files already published from the same batch and unrelated pre-existing files remain untouched, so a multi-file transfer is not one filesystem-wide atomic operation.

## Encryption and Identity

QUIC uses TLS 1.3 for transport. Dukto also derives application-session keys with Noise. The self-signed QUIC certificates are not verified against a certificate authority, and Dukto does not persist or pin a peer's Noise key. The session is encrypted, but it does not authenticate a person's real-world identity or by itself prevent an active intermediary. Sender names, host names, and device IDs are self-reported values.

Protocol 0.2 headers can include a sender object with a device ID, display name, host name, and platform. The receiver rejects a sender object whose device ID differs from the header's `sender_device_id`. This consistency check does not prove that either value belongs to a particular person or machine.

## Path Safety

Received paths go through validation before a file is created:

- Relative paths containing `..` are rejected.
- Absolute paths are rejected.
- Names are sanitized for characters that are invalid on supported platforms.
- Existing destination paths are not replaced; a numbered conflict name is selected.

These checks reduce unsafe path writes and accidental data loss. They do not establish trust in the sender.

## Cancellation and Errors

When a sender cancels a transfer, it resets the active transfer streams with application code `0xD0170`; the LAN adapter also closes the QUIC connection with reason `dukto:transfer-cancelled:v1`. The receiver recognizes the reserved marker and reports a remote cancellation; an ordinary connection failure remains a connection error.

After its last byte, the sender has nothing left to reset, and the receiver may already have read everything. The stream that carries the receipt is still open, so both devices use it with the same code: a sender that cancels stops that stream, and a receiver that cancels resets it. An internet connection stays open for the next transfer.

A cancellation does not undo files that are already saved. If the receiver has saved every file, it reports the transfer as received, even when the sender cancels before it gets the receipt, and it no longer accepts a cancellation of its own. If a file is still missing, both devices report a cancellation. A connection that is lost before the receipt is still an error on both devices.

Versions up to 0.3.0 do not send this signal after the last byte. A receiver with a newer version still reports saved files as received when an older sender cancels. When an older receiver cancels after the last byte, over the internet or from the command line, the sender still reports an error.

When a person selects **Disconnect** on an internet connection, Dukto closes it with application code `0xD0173` and reason `dukto:disconnected:v1`, and the other device shows that the person disconnected. No message goes before it. Versions up to 0.3.0 close with `0xD0170` instead and treat the new code as a lost connection, so with one of them on either side the other device shows a lost connection. If the close does not arrive, the connection also ends as lost.

A disconnect, cancellation, protocol error, or filesystem error can stop a transfer. The receiver removes only the incomplete staged file. Files that finished earlier in the batch and files that existed before the transfer are preserved. Dukto does not resume interrupted transfers.

## Acceptance Timeout

The receiver waits up to 60 seconds for the user to accept or reject an incoming request. An unanswered request is rejected and its connection is closed.

## Progress and Completion

Protocol 0.2 uses a receipt containing the transfer ID, item count, and bytes received. The sender validates that receipt before reporting success. Progress reaching 100% means the sender has streamed the expected bytes; only a valid receiver receipt confirms completion.

Both directions report the cumulative transfer rate for the active session. Receive timing begins after the request is accepted.

Updated senders add an optional `selected_items` manifest to the transfer header. Each entry has a stable `item_id`, a display `name`, a `kind`, `size_bytes`, and an `item_count` describing how many consecutive wire entries belong to that selection. A selected folder is one progress row whose bytes include its descendants. Receivers validate the manifest totals and track each selection independently, including empty files and folders. Names are display labels; filesystem destinations still come from validated item metadata.

Local progress events carry the selected list once and an `item_progress` update for the current selection. Receiving an item's last byte is followed by publishing the staged file before marking that item complete. A folder completes after every entry has been handled. Completed rows remain visible until dismissed, while overall sender success still requires the receiver's final receipt.

The manifest is additive JSON metadata, so older receivers ignore it. When an older sender omits it, the receiver adds individual wire entries to its progress list as their metadata arrives. The same fallback applies if a manifest would make the serialized header exceed 60,000 bytes, keeping the header within the encrypted message limit.
