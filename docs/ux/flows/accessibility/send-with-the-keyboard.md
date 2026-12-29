---
id: send-with-the-keyboard
name: "Send files with the keyboard and a screen reader"
persona: keyboard-screen-reader
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "Only the keyboard and a screen reader are used."
---

## User goal

Send a file without a pointer.

## Steps

1. **Press Tab until the actions button of the device** → its name includes the device and its host.
2. **Press Enter, choose Add files with the arrow keys, and press Enter** → the file picker opens.
3. **Choose a file and press Tab until Send** → each control has a name and a visible focus.
4. **Press Enter** → the state of the transfer can be read.
5. **Press Tab until Dismiss after the end and press Enter** → the focus goes to a sensible place.

## Expected result

The file was sent and the result was announced.

## Criteria

- **C1** The actions button is named after the device.
- **C2** The menu works with the arrow keys, Enter, and Escape.
- **C3** The focus is always visible and is not lost when a button or a transfer leaves or changes.
- **C4** Waiting, sent, and failed are announced.
- **C5** No state depends only on color.
