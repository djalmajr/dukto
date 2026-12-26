---
id: receive-in-background-on-android
name: "Receive in the background on Android"
persona: nearby-receiver
platforms: [android]
entry: "The Dukto main window"
preconditions:
  - "Receive in the background is off."
---

## User goal

Receive while the phone shows another app.

## Steps

1. In Settings, **turn Receive in the background on** → Android asks for notifications when they are not allowed yet.
2. **Refuse** → the switch stays off and a message explains it, with an Open settings button.
3. **Select Open settings, allow notifications, and return** → the switch is on and a permanent notification appears.
4. **Open another app and send a file from a computer** → a notification shows the request, with Accept and Reject.
5. **Accept on the notification** → the file is received while the other app stays on the screen.

## Expected result

The request arrives although Dukto is not on the screen.

## Criteria

- **C1** The option is saved only with the notification permission.
- **C2** Turning it off never asks for a permission.
- **C3** A permanent notification is visible while the option is on.
- **C4** A request arrives while another app is on the screen.
- **C5** Accept and Reject on the notification answer only their own request, and only the first answer counts.
- **C6** After an answer on the notification, the dialog in Dukto stops asking.
- **C7** Going back from the first screen leaves Dukto open, and requests still arrive.
- **C8** After the Open settings button, the option goes on when the person returns with the permission, also when that was the button below Notifications. It stays off without the permission, and when Settings was closed.
