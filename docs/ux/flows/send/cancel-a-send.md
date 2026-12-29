---
id: cancel-a-send
name: "Cancel a send"
persona: nearby-sender
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "A large file is selected for a device."
---

## User goal

Stop a transfer that was a mistake.

## Steps

1. **Select Send, then Cancel while it waits for confirmation** → the transfer leaves the card.
2. On the other device, **look at the request** → the dialog closed without an answer.
3. **Send again, accept, and select Cancel during the progress** → the transfer leaves the card.
4. On the other device, **open the destination folder** → there is no incomplete file.

## Expected result

Nothing incomplete is left on either device.

## Criteria

- **C1** Canceling removes only the chosen transfer.
- **C2** Canceling while waiting closes the request on the other device.
- **C3** Canceling during the transfer leaves no incomplete file on the other device.
- **C4** The other device says that the transfer was canceled, not that the connection was lost.
- **C5** A cancel that crosses the acceptance or the completion ends both devices in one consistent state.
- **C6** A tap on Cancel does nothing else when the transfer ends before the finger leaves the screen.
