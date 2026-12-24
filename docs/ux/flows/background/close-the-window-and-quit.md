---
id: close-the-window-and-quit
name: "Close the window and quit"
persona: nearby-receiver
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "Keep receiving when the window is closed is off."
---

## User goal

End the app with the close button.

## Steps

1. **Close the window** → the app ends and no icon is left.
2. **Open Dukto, turn the option on in a desktop without a tray** → the switch returns to off and a message explains it.
3. **Close the window** → the app ends.

## Expected result

The app never stays hidden without a way to return.

## Criteria

- **C1** With the option off, closing the window ends the app.
- **C2** Without a tray, the switch goes back to off and the reason is shown.
- **C3** When the icon cannot be shown, closing the window ends the app.
- **C4** In any order of option changes, tray failures, and closing, the window is hidden only while the icon is visible. When the desktop answers late, its last answer counts, and opening Dukto again shows the window.
- **C5** Closing the window during a transfer warns the person or keeps the transfer.
