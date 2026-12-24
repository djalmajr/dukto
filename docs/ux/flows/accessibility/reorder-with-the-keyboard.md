---
id: reorder-with-the-keyboard
name: "Reorder devices with the keyboard"
persona: keyboard-screen-reader
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "Two or more devices are in the list."
---

## User goal

Change the order without dragging.

## Steps

1. **Press Tab until the header of a card** → its name says which device it reorders.
2. **Press the Down arrow** → the card moves one place, keeps the focus, and the change is announced.
3. **Press the Up arrow at the top** → nothing changes.

## Expected result

The new order is saved and was announced.

## Criteria

- **C1** The arrow keys move the card one place.
- **C2** The focus stays on the moved card.
- **C3** Each move is announced with the new position.
