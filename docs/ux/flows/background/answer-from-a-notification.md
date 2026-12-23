---
id: answer-from-a-notification
name: "Answer a request from a notification"
persona: nearby-receiver
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "Notifications are on in Dukto and allowed by the system."
  - "The window is hidden or behind another app."
---

## User goal

Notice a request while doing something else.

## Steps

1. **Send a file from another device** → a notification shows "Incoming transfer", the item count, and the sender.
2. On macOS, **select the notification** → the window returns with the request.
3. **Accept and hide the window again** → a second notification says that the transfer was received.

## Expected result

The request was answered in time and the end was announced.

## Criteria

- **C1** A request and a completed receive each give one notification.
- **C2** There is no notification while Dukto is in focus or when notifications are off.
- **C3** The text uses the language of the app and the right plural.
- **C4** A hostile sender name cannot change the notification.
- **C5** On macOS, selecting the notification shows the window.
- **C6** A slow or failing notification does not delay the transfer.
