---
id: close-the-window-and-keep-receiving
name: "Close the window and keep receiving"
persona: nearby-receiver
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "Keep receiving when the window is closed is on. It is on by default on macOS and Windows and off on Linux."
  - "The desktop shows a tray or a menu bar."
---

## User goal

Keep receiving without a window on the screen.

## Steps

1. **Close the window** → the window leaves and the Dukto icon stays in the menu bar or system tray.
2. **Look at the list on another device** → this device is still there.
3. **Send a file from the other device** → a notification appears on this device.
4. **Select Open Dukto in the icon menu** → the window returns with the request.

## Expected result

The request can be answered although the window was closed.

## Criteria

- **C1** Closing the window keeps the app running.
- **C2** The icon is on the screen while the option is on.
- **C3** The device stays visible to others and receives while the window is hidden.
- **C4** The window returns with the request that is waiting.
- **C5** On macOS, closing the window gives the focus back to the previous app.
- **C6** On macOS, Dukto leaves the Dock while the window is closed, and comes back with the window.
