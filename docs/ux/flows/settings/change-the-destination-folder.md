---
id: change-the-destination-folder
name: "Change where files are saved"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "A second folder exists and can be written."
---

## User goal

Save received files in another place.

## Steps

1. In Settings, **select Change next to Save files to** → the folder picker opens.
2. **Cancel it** → the folder does not change.
3. **Choose another folder** → the field shows it.
4. **Receive a file** → it is in the new folder.
5. On Android, **choose a folder that cannot be written** → a message asks for a writable folder.
6. On iPhone and iPad, **open Settings** → the field names the folder in the Files app, and there is no Change.

## Expected result

New files go to the chosen folder, also after a restart.

## Criteria

- **C1** The picker of each system is used.
- **C2** The choice is kept after a restart.
- **C3** Canceling keeps the current folder.
- **C4** A folder that cannot be used shows a message and the old folder stays.
- **C5** The next transfer uses the new folder.
- **C6** A long path shows its end, with the name of the folder, and the whole path in a tooltip.
- **C7** On iPhone, where the folder is fixed, Settings says where the files are and offers no change.
