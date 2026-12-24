---
id: change-the-device-name
name: "Change the device name"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Dukto is open on two devices."
---

## User goal

Be recognized by other people.

## Steps

1. In the title bar, **select Settings** → the current name is in the User name field and Save is not available.
2. **Type a new name and select Save** → the title bar shows the new name.
3. **Look at the other device** → the card shows the new name.
4. **Clear the field and press Enter** → "Enter a user name." is shown.

## Expected result

Both devices show the new name, also after a restart.

## Criteria

- **C1** The new name is used at once and after a restart.
- **C2** Other devices see the new name.
- **C3** An empty name is refused with a message.
- **C4** Text that is being typed is not lost when another setting changes.
- **C5** The message about an empty name follows the language and leaves when the person types.
