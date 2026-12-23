---
id: reject-a-transfer
name: "Reject a transfer"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
---

## User goal

Refuse files that were not expected.

## Steps

1. When the request appears, **select Reject** → the dialog closes.
2. **Open the destination folder** → there is no new file.
3. **Ask for a new transfer from the same person** → a new request appears.

## Expected result

Nothing was saved and the app keeps receiving.

## Criteria

- **C1** Reject saves nothing.
- **C2** Both devices learn about the refusal.
- **C3** A rejected request leaves no transfer on the card of the receiving device.
- **C4** Over the internet, a refusal keeps the other device connected.
