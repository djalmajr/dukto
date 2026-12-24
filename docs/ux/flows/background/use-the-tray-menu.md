---
id: use-the-tray-menu
name: "Open and quit from the tray"
persona: nearby-receiver
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "The window is hidden and the icon is on the screen."
---

## User goal

Return to Dukto or end it completely.

## Steps

1. **Open the menu of the icon** → Open Dukto and Quit Dukto are offered in the language of the app.
2. **Select Open Dukto** → the window returns to the front. On Windows, a left click on the icon does the same.
3. **Close the window and select Quit Dukto** → the icon leaves and other devices stop listing this one.

## Expected result

Dukto is closed and is not listed anywhere.

## Criteria

- **C1** The menu follows the language of the app.
- **C2** Open Dukto brings the window back, also when it was minimized.
- **C3** Quit Dukto ends the app and removes the device from other lists.
- **C4** Opening Dukto again while it is hidden shows the same window instead of a second app.
