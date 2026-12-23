---
id: turn-background-receiving-on-and-off
name: "Turn receiving with the window closed on and off"
persona: nearby-receiver
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "The desktop shows a tray or a menu bar."
  - "Keep receiving when the window is closed is off."
---

## User goal

Choose what the close button does.

## Steps

1. In Settings, **turn Keep receiving when the window is closed on** → the switch moves and the choice is saved.
2. **Quit Dukto and open it again** → the switch in Settings is still on.
3. **Turn it off** → the switch moves and the choice is saved.

## Expected result

The switch and the close button agree, also the next time Dukto opens.

## Criteria

- **C1** Each change is saved.
- **C2** Settings shows the saved choice when the page loads again.
