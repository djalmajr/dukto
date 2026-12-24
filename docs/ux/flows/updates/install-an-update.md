---
id: install-an-update
name: "Download and install an update"
persona: nearby-receiver
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "A newer version is published."
  - "No transfer is running."
---

## User goal

Use the new version with little effort.

## Steps

1. **Open Dukto** → a dialog shows the new version, the current one, and the release notes.
2. **Select Download update** → the progress is shown and the dialog cannot be closed.
3. **Select Install and restart** → Dukto closes and opens with the new version.

## Expected result

Settings shows the new version.

## Criteria

- **C1** The dialog shows both versions and the notes.
- **C2** The progress is right with a known and an unknown size.
- **C3** A failed download shows the reason and Retry download.
- **C4** A failed installation can be repeated without a new download.
- **C5** When the app cannot restart, a message asks for a manual restart and stays.
- **C6** An update with a wrong signature is refused.
