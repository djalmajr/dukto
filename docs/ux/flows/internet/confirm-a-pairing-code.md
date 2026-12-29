---
id: confirm-a-pairing-code
name: "Confirm the 8-digit code"
persona: internet-peer
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Both devices have internet access and are on different networks."
  - "The joining device imported an invitation that is not a link."
---

## User goal

Prove that both people see the same invitation.

## Steps

1. In the dialog, **type the 8 digits that the inviter sees** → only digits are accepted and Confirm code becomes available.
2. **Select Confirm code** → "Connecting…" is shown and then the device appears in the list.
3. **Type a wrong code in a new attempt** → the devices do not connect.

## Expected result

The devices connect only with the right code.

Review: the code field appears only after pasting the internal JSON form of an invitation, which the app does not show to anyone. Confirm whether this step stays in the product.

## Criteria

- **C1** Only 8 digits can be confirmed.
- **C2** A wrong code does not connect.
- **C3** A person can reach the code field from the app.
- **C4** A refused code shows the error and lets the person start again, without restarting Dukto.
