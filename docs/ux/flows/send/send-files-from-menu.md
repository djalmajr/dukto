---
id: send-files-from-menu
name: "Send files from the device menu"
persona: nearby-sender
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "The receiving device is in the list."
---

## User goal

Send chosen files or folders to one device.

## Steps

1. On the card of the device, **open the actions menu** → Add files is offered, with Add folders except on iPhone and iPad.
2. **Choose Add files and pick two files** → the card lists both names, the item count, and the total size.
3. **Select Send** → the card shows "Waiting for confirmation..." and the total size.
4. **Accept on the other device** → "Sending 2 files", the bytes, the speed, and the state of each file are shown.
5. **Wait for the end** → the box shows "2 files sent" and stays in the card until it is dismissed.
6. **Select Dismiss** → the transfer leaves the card.

## Expected result

The other device has the files with the same content, and this device shows "2 files sent".

## Criteria

- **C1** The menu offers folders on every platform except iOS, and photos and videos only on phones.
- **C2** The preview shows the picked items once each, with the item count and total size.
- **C3** "Waiting for confirmation..." is shown until the other person accepts.
- **C4** Each selected item has its own progress, also with equal names, folders, and empty files.
- **C5** "2 files sent" appears only after the other device confirms every byte.
- **C6** Folders arrive with their structure and empty folders.
- **C7** A completed transfer stays visible until it is dismissed.
- **C8** When Send cannot start, a message says why and the selection stays.
- **C9** The second half of a double tap on the menu does nothing to the device behind it.
- **C10** With the card menu open, Back closes the menu and stays on the same page; the next Back does what it did with no menu open. Closing the menu another way leaves no extra step, and Back does not open it again.
- **C11** The chosen files sit above the transfer boxes, and when the first choice arrives with Send out of view, the list scrolls just enough to show Send without animation. Nothing scrolls when Send is already in view, when the choice changes from one file to another, or by progress.
- **C12** The action of a screen reader on the menu button opens the menu, and on an item chooses it and closes the menu.
