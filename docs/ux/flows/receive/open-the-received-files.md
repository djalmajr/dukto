---
id: open-the-received-files
name: "Open the folder with the received files"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "At least one file was received."
---

## User goal

Reach the received files from the app.

## Steps

1. In the title bar, or in the header of a phone, **select Open destination folder** → the file manager opens the folder. On Android it is the files app of the system, and on iPhone and iPad it is the Files app.
2. **Rename that folder outside Dukto and select it again** → "Could not open the destination folder." is shown for a few seconds.
3. In the box of a received transfer, **select Open folder** → the message is in the box, and the file manager opens the folder after its name is back.

## Expected result

The file manager shows the received files.

## Criteria

- **C1** The button opens the configured folder.
- **C2** A folder that no longer exists shows a message that leaves by itself.
- **C4** The header of a phone shows the button and still fits on a screen 320 pixels wide.
- **C5** On Android, the button opens the folder chosen in Settings, in the internal storage or on a memory card.
- **C6** On a phone, a double tap opens the folder once.
- **C7** Open folder is in the box of each received transfer, which says when the folder cannot be opened.
- **C8** Every passing message of Dukto appears just below the title bar, or the header of a phone, with or without a dialog open.
