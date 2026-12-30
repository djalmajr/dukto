# Security

Dukto encrypts transfers. There is no plaintext transfer mode. Encryption protects the contents in transit, but it does not by itself verify that a peer represents a particular person or device.

## Encryption

Dukto uses QUIC with TLS 1.3 and establishes a Noise session for application data. The QUIC certificates are self-signed and are not verified against a certificate authority. Noise derives session keys, but Dukto does not verify or persist a trusted peer key. An active intermediary may therefore establish separate encrypted sessions with each side.

This design provides encrypted transport, not authenticated identity. Device names, host names, and advertised IDs are labels supplied by the peer. Do not treat them as proof of who is sending a transfer.

The experimental internet path adds invitation possession, authenticated iroh endpoint IDs, transcript-bound pairing, and a bound Noise session. Its rendezvous document is encrypted on the client and relays do not receive plaintext transfer data. Relay operators can still observe IP addresses, timing, duration, and traffic volume. See [Internet Transfers](internet-transfers.md) for the configuration and current release boundary.

## Approval and trust

The graphical app asks you to accept or reject each incoming transfer. The CLI requires the explicit `--accept` option before it automatically accepts transfers. There is no persistent pairing or trusted-device list.

Review the sender and the item list before accepting. An incoming request cannot be accepted by clicking outside it or pressing Escape. Settings can be closed by clicking its overlay or pressing Escape.

## Safe file handling

Received paths are checked to prevent writing outside the selected destination. Dukto rejects traversal, absolute paths, and symbolic links in incoming parent-directory paths, sanitizes names that are invalid on supported systems, and chooses a conflict name instead of overwriting an existing file. The destination selected by the user may itself be a symbolic link.

Each incoming file is staged next to its destination and published only after the complete file has arrived. If a transfer is canceled, disconnected, or fails before that point, Dukto removes the incomplete staged file. If the system ends Dukto during a transfer, the staged file, whose name starts with `.dukto-partial-`, stays in the folder. The next accepted transfer that saves a file in the same folder removes it, if it has not changed for more than one hour. Dukto checks the exact name and never removes a folder or a link this way. Files completed before a batch is interrupted and files that existed before the transfer remain intact. This is per-file safety; a batch is not an all-or-nothing filesystem transaction.

## Data on the device

Dukto stores its device ID and app settings locally. It does not keep a transfer history or a list of trusted peers. File contents are not included in diagnostic logs.

## Usage totals

If you turn on sharing of usage information, Dukto keeps simple counts on your device. The counts say whether another device was found, how many times a transfer from your device finished, was canceled, or failed and the general reason, and which kind of connection it used. They stay on your device until they are sent.

At most once a day, the app sends those counts to `https://usage.dukto.app/v1/daily`. It also sends the version of the app and the kind of device, such as macOS or Android. It sends this only in a published release of the app, and only after you said yes. The app checks your answer again just before sending, and it marks the day as sent before the request leaves, so the same day is not sent twice.

The report never includes your name, the name or address of your device, the names or sizes of files, the time of day, or your language. It has no cookie and no browser-style identifier. Turning sharing off removes the counts stored on the device, and turning it back on the same day does not send a second report. If the service cannot be reached, the counts stay on the device and are tried again later. The report shows nothing on the screen.

To turn it off, open Settings and turn off Share usage information. That stops the counting and removes the counts already stored.
