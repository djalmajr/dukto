---
id: invite-by-link-or-qr
name: "Invite a device by link or QR code"
persona: internet-peer
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Both devices have internet access and are on different networks."
---

## User goal

Let a person on another network connect to this device.

## Steps

1. In the title bar, **select Add device over the internet** → the dialog offers Create invite and a field for a link.
2. **Select Create invite** → a QR code, an 8-digit code, and "Waiting for the other device" are shown.
3. **Select Copy link** → "Invitation link copied" is shown.
4. **Select Share QR code** → the share sheet opens, or the image is copied when sharing is not available.
5. **Wait for the other person to open the link** → the dialog closes and their device appears in the list with Direct or Via server.

## Expected result

The other device is in the list and can send and receive.

## Criteria

- **C1** Create invite shows its progress and then the QR code and the 8-digit code.
- **C2** Copy link copies the invitation and confirms it.
- **C3** Share QR code shares or copies the image, and closing the share sheet is not an error.
- **C4** When the other device connects, the dialog closes and its card appears.
- **C5** Without internet, Create invite ends with a message and can be repeated.
- **C6** On a screen at scale 1, each module of the QR code has at least 2 pixels, and the dialog fits in a window of 600 by 600 pixels.
- **C7** A screen reader gets the confirmations and the errors while the dialog is open.
