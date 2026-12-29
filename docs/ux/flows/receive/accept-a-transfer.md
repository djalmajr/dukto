---
id: accept-a-transfer
name: "Accept a transfer"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "Dukto is open and in focus on the receiving device."
---

## User goal

Receive files from a person nearby.

## Steps

1. When the other person sends, **read the dialog** → "Incoming transfer", the sender's name, host name and platform, the item count, and the total size are shown.
2. **Select outside the dialog and press Escape** → the dialog stays open.
3. **Select Accept** → the dialog closes and the card of the sender has a box with "Receiving 1 file", the bytes, the speed, and the state of each file.
4. **Wait for the end** → the box shows "1 file received", with Dismiss and Open folder.
5. **Receive again** → the new box is on top, and the first one collapses when the second one ends.
6. **Select Dismiss all** → both boxes leave the card.

## Expected result

The files are in the destination folder with the same content.

## Criteria

- **C1** The dialog identifies the sender, the item count, and the total size.
- **C2** A click outside and Escape do not answer or close the dialog.
- **C3** No file is written before Accept.
- **C4** "1 file received" appears only when every advertised item and byte arrived.
- **C5** A second click on Accept does not accept the next request.
- **C6** When the answer cannot be delivered, the dialog stays and shows a message.
- **C7** A sender that is not in the list still gets a card during the transfer.
- **C8** A sender cannot write outside the destination folder.
- **C9** A long name of the sender is shown whole.
- **C10** The second half of a double tap on Accept does nothing to what was behind the dialog, and a tap after that works the first time.
- **C11** The transfer that ended last stays open, and the ones that finished before it collapse, except those that the person changed.
- **C12** Dismiss all is offered when two or more finished, and leaves the transfers that run or failed.
- **C13** The title gives the number of files only when the whole list is known, and is announced once.
