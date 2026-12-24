---
id: open-the-received-files
name: "Open the folder with the received files"
persona: nearby-receiver
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "At least one file was received."
---

## User goal

Reach the received files from the app.

## Steps

1. In the title bar, **select Open destination folder** → the file manager opens the folder.
2. **Rename that folder outside Dukto and select it again** → "Could not open the destination folder." is shown for a few seconds.

## Expected result

The file manager shows the received files.

## Criteria

- **C1** The button opens the configured folder.
- **C2** A folder that no longer exists shows a message that leaves by itself.
- **C3** Phones do not show the button.
