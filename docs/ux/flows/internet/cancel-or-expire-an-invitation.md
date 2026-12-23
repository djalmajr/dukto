---
id: cancel-or-expire-an-invitation
name: "Cancel an invitation or let it expire"
persona: internet-peer
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "An invitation was created and nobody used it."
---

## User goal

Be sure that an old invitation no longer gives access.

## Steps

1. In the invitation, **select Cancel** → the dialog returns to Create invite.
2. **Open the old link on the other device** → it does not connect.
3. **Create a new invitation and wait 5 minutes** → "Invitation expired" is shown and the dialog returns to Create invite within 30 seconds.

## Expected result

The old links do not work and a new invitation can be created.

## Criteria

- **C1** Cancel ends the invitation.
- **C2** After 5 minutes the link is refused.
- **C3** The screen says "Invitation expired" and offers a new invitation.
- **C4** A connected device stays connected after the invitation expires.
- **C5** A device that connects at the moment of the cancel or the limit is either connected on both sides or on none.
