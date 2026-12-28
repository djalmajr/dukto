---
id: transfer-and-disconnect
name: "Transfer over the internet and disconnect"
persona: internet-peer
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices are connected by an invitation."
---

## User goal

Exchange several files and then end the connection.

## Steps

1. On the internet card, **add a file and select Send** → the other person gets a request.
2. **Accept on the other device** → the transfer ends with "1 file sent" and the card stays.
3. **Send a file in the other direction** → it works in the same connection.
4. **Reject one transfer** → the card stays.
5. In the title bar, **select Add device over the internet** → the dialog says that a device is already connected over the internet.
6. **Open the actions menu and choose Disconnect** → the card leaves on both devices, also when it has transfers, and the other device shows "The other device disconnected."

## Expected result

The files arrived and no connection is left.

## Criteria

- **C1** Content is the same over a direct connection and over a relay.
- **C2** The device stays in the list after a completed, rejected, or canceled transfer.
- **C3** Both devices can send.
- **C4** Disconnect removes the card and its transfers on both devices. A device that is also on the local network keeps its card and its transfers.
- **C5** A device that is also on the local network appears once.
- **C6** Two sends at the same moment, one from each side, both end with a clear result.
- **C7** With a device connected, the internet dialog says so and offers no new invitation.
- **C8** After Disconnect, the other device says that the person disconnected and not that the connection was lost. The notice leaves by itself after 3.5 seconds.
- **C9** While a transfer waits or runs, Add files, Add folders, and Add photos and videos are disabled, and Disconnect works.
- **C10** When the card leaves, the keyboard focus stays on the page or in the open dialog.
