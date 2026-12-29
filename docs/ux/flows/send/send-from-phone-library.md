---
id: send-from-phone-library
name: "Send photos and videos from a phone"
persona: nearby-sender
platforms: [android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "The phone has photos and one document."
---

## User goal

Send photos from the phone gallery.

## Steps

1. **Open the actions menu of the device and choose Add photos and videos** → the photo picker of the system opens.
2. **Select two photos** → the card lists both with their size.
3. **Open the menu again, choose Add files, and cancel the picker** → the two photos are still selected.
4. **Select Send and accept on the other device** → both photos arrive.

## Expected result

The other device has the photos with their original content.

## Criteria

- **C1** The system photo picker opens and allows several items.
- **C2** Closing a picker without a choice keeps the current selection.
- **C3** Android folders keep their names, sizes, and structure.
- **C4** Temporary copies are released after a send, a cancel, or a dismissal, and never while they are in use.
- **C5** Every chosen photo is listed and arrives, also when two have the same name.
- **C6** After a visit to another app with the photo picker open, the picker answers, the device menus work, and the selection is kept.
