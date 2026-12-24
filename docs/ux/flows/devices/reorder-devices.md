---
id: reorder-devices
name: "Reorder devices by dragging"
persona: nearby-sender
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "At least three devices are in the list."
---

## User goal

Keep the devices that are used most at the top.

## Steps

1. **Drag the header of a card** (on a phone, hold it first) → a preview follows the pointer and the list opens space for it.
2. **Drop it above another card** → the new order stays.
3. **Drag again and press Escape** → the previous order returns.
4. **Close and open Dukto** → the saved order is still used.

## Expected result

The chosen order is kept, also for devices that are away.

## Criteria

- **C1** Dropping a card saves the new order.
- **C2** Escape or a canceled pointer restores the previous order.
- **C3** The order survives a restart, and an absent device returns to its place.
- **C4** A device that leaves during a drag does not change the other devices.
- **C5** When the order cannot be saved, "Could not save the order of the devices. Please try again." is shown and the old order returns.
- **C6** On a phone, a finger that slides over a card scrolls the list and never changes the order.
