---
id: turn-notifications-on-and-off
name: "Turn notifications on and off"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Notifications are on."
---

## User goal

Stop or restore the notifications of Dukto.

## Steps

1. In Settings, **turn Notifications off** → the switch moves and the choice is saved.
2. **Receive a file with the window hidden** → there is no notification.
3. **Turn it on again with two fast clicks** → only one change is made.

## Expected result

The switch and the notifications agree.

## Criteria

- **C1** The switch shows the saved value, also after a failure.
- **C2** Fast clicks make one change at a time.
- **C3** With the switch off there is no notification.
- **C4** While the value is not known, the switch is not available.
- **C5** The choice is saved and shown again when the page loads again.
