---
id: send-by-drag-and-drop
name: "Send files by dropping them on a device"
persona: nearby-sender
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "At least two devices are in the list."
---

## User goal

Send files without opening a file dialog.

## Steps

1. **Drag files from the file manager over a card** → that card is highlighted and shows "Drop files to send".
2. **Move to another card** → only the card under the pointer is highlighted.
3. **Drop the files** → they appear in the preview of that card.
4. **Drop files outside every card** → nothing changes.

## Expected result

The files are in the preview of the device under the pointer.

## Criteria

- **C1** The highlighted card is the one under the pointer on every screen scale.
- **C2** Only the device under the pointer receives the files.
- **C3** A drop outside the cards or over an unavailable device is ignored.
