---
id: postpone-an-update
name: "Postpone an update because of a transfer"
persona: nearby-receiver
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "A newer version is published."
  - "A transfer is running or a request is waiting."
---

## User goal

Finish the transfer before the app restarts.

## Steps

1. **Receive a request while the update dialog is open** → the request is shown and the update dialog waits.
2. **Accept it and select Install and restart** → a message asks to wait for the transfers.
3. **Wait for the end and select Retry installation** → the installation starts.
4. **In another run, select Later** → the dialog closes and does not return by itself.

## Expected result

The transfer ended and the update was installed after it.

## Criteria

- **C1** A request is never covered by the update dialog.
- **C2** The installation does not start while a transfer or a request is active.
- **C3** An installation and a new transfer never start together.
- **C4** After Later, the dialog does not return by itself.
- **C5** A send during the installation says that an update is being installed.
