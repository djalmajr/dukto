---
id: collapse-a-device
name: "Collapse the card of a device"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "A large file is arriving."
---

## User goal

Keep the list short and still know how the transfers are going.

## Steps

1. On the card of the device, **select the arrow beside the actions menu** → only the header stays, with "Receiving 1 file", the percentage, and a bar at the bottom edge.
2. **Wait for the end** → the card stays collapsed and shows "1 file received".
3. **Select the arrow** → the box of the transfer is as it was.
4. **Collapse the card again and add a file from the actions menu** → the card opens and shows Send.

## Expected result

The person chose what was on the screen, and no failure passed without a sign.

## Criteria

- **C1** The arrow is there only while the card has transfers.
- **C2** The summary gives a failure first, then what runs with the percentage of all the bytes, then what finished.
- **C3** Only the person collapses the card, and it stays collapsed when transfers arrive, progress, end, or fail.
- **C4** The card opens by itself when files are added.
- **C5** Opening the card shows each box as it was. Without transfers, the card starts again.
- **C6** The arrow takes the focus from inside the card, and does not reorder or drag the card.
- **C7** A card that loses its internet connection stays collapsed.
- **C8** The state is announced without the percentage.
