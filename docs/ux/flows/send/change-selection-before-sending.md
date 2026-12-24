---
id: change-selection-before-sending
name: "Change the selection before sending"
persona: nearby-sender
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices are in the list."
---

## User goal

Fix a wrong selection before anything leaves the device.

## Steps

1. **Add files to the first device and other files to the second** → each card shows only its own files.
2. **Select Remove next to one file** → the count and the size go down.
3. **Add the same file twice** → it is listed once.
4. **Select Cancel on the first card** → its preview closes and the second card does not change.
5. **Close Dukto on the second device** → its selection is discarded.

## Expected result

Only the intended files stay selected, each with its device.

## Criteria

- **C1** Each device has its own selection.
- **C2** The same path is listed once.
- **C3** A slow picker result goes to the device that asked for it.
- **C4** The selection of a device that left is discarded and does not return with it.
- **C5** For any order of adding, removing, canceling, and leaving, every file is either selected once or released once.
- **C6** On a touch screen, a tap on the actions menu does not press what is behind it, such as Send.
