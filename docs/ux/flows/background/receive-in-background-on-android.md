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
2. **Refuse** → the switch stays off and a message explains it.
3. **Allow** → the switch is on and a permanent notification appears.
4. **Open another app and send a file from a computer** → a notification shows the request.

## Expected result

The request arrives although Dukto is not on the screen.

## Criteria

- **C1** The option is saved only with the notification permission.
- **C2** Turning it off never asks for a permission.
- **C3** A permanent notification is visible while the option is on.
- **C4** A request arrives while another app is on the screen.
