---
id: answer-with-the-keyboard
name: "Answer a request with the keyboard and a screen reader"
persona: keyboard-screen-reader
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "Only the keyboard and a screen reader are used."
---

## User goal

Decide about a request without a pointer.

## Steps

1. When a request arrives, **listen** → the dialog title, the sender, the count, and the size are announced.
2. **Press Tab** → the focus moves only between Reject and Accept.
3. **Press Escape** → the dialog stays.
4. **Press Enter on Accept** → the dialog closes and the focus returns to the page.

## Expected result

The request was answered with full information.

## Criteria

- **C1** The dialog takes the focus and announces its title and description.
- **C2** The sender's name is part of what is announced.
- **C3** The focus stays inside the dialog and returns to the previous control.
- **C4** An error in the answer is announced.
- **C5** Received, failed, and a missing answer of the other device are announced, without the changes of the speed.
