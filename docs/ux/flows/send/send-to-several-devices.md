---
id: send-to-several-devices
name: "Send to several devices at the same time"
persona: nearby-sender
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Three devices are on the same network."
  - "The files are large enough to overlap."
---

## User goal

Send without waiting for the previous transfer.

## Steps

1. **Send a large file to the first device** → its progress moves.
2. **Send another file to the second device** → both cards show their own progress.
3. **Receive a file from the second device** → the card shows sending and receiving separately.
4. **Cancel one transfer** → the others continue.

## Expected result

Every transfer ends with its own result.

## Criteria

- **C1** Transfers on different cards never change each other.
- **C2** Equal file names sent at the same time are both kept.
- **C3** Sending and receiving with the same device are told apart by text and color.
- **C4** Rows keep their position and focus while the progress changes.
