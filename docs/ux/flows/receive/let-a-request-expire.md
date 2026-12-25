---
id: let-a-request-expire
name: "Let a request expire"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "Nobody is at the receiving device."
---

## User goal

Return to a device that is not blocked by an old request.

## Steps

1. **Leave a request without an answer for 60 seconds** → the dialog closes by itself.
2. **Look at the sending device** → it shows "Transfer rejected or expired."
3. **Send again and accept** → the transfer works.

## Expected result

The old request is gone and new requests work.

## Criteria

- **C1** The dialog closes 60 seconds after the request arrived.
- **C2** An answer that crosses the limit has one result on both devices.
- **C3** An expired request does not block an update or a new transfer.
- **C4** A tap that is on its way when the dialog closes by itself does nothing to what was behind it.
