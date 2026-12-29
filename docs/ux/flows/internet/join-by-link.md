---
id: join-by-link
name: "Join with a pasted link"
persona: internet-peer
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Both devices have internet access and are on different networks."
  - "The person received an invitation link."
---

## User goal

Connect to the device that sent the link.

## Steps

1. In the title bar, **select Add device over the internet** → the dialog shows the Invitation link field.
2. **Paste the link and select Connect** → "Connecting…" is shown.
3. **Wait** → the dialog closes and the other device is in the list with Direct or Via server.
4. **Try an old link in a new attempt** → "This invitation no longer works. Ask for a new one." is shown and the field is empty.

## Expected result

The device of the inviter is in the list and can send and receive.

## Criteria

- **C1** A valid link connects without another question.
- **C2** While it connects, a card shows "Connecting…".
- **C3** An invalid, used, or expired link shows a message and does not connect.
- **C4** The card shows Direct or Via server.
- **C5** The message of a failed connection can be dismissed or leaves by itself.
- **C6** A used, expired, or canceled invitation leaves the field after the message. When the network fails before the invitation is used, the link stays for a new try. After that point the link also stays, but a new try says that the invitation no longer works.
