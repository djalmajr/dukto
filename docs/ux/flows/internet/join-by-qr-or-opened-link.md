---
id: join-by-qr-or-opened-link
name: "Join by scanning a QR code or opening a link"
persona: internet-peer
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Both devices have internet access and are on different networks."
  - "The person can see the QR code or the link of the invitation."
---

## User goal

Connect without copying anything.

## Steps

1. With Dukto closed, **scan the QR code with the camera or select the link** → the system opens Dukto and the dialog shows "Connecting…".
2. **Wait** → the dialog closes and the other device is in the list.
3. With another internet device connected, **open a new link** → the current connection stays and a message is shown.

## Expected result

Dukto is in front and connected to the inviter.

## Criteria

- **C1** The link opens Dukto when it is closed, hidden, or already open.
- **C2** The QR code contains the same link that Copy link gives.
- **C3** A link that arrives during a connection does not replace it and says why.
- **C4** The same link delivered twice connects once.
