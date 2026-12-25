---
id: use-settings-with-the-keyboard
name: "Use Settings with the keyboard and a screen reader"
persona: keyboard-screen-reader
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "Only the keyboard and a screen reader are used."
---

## User goal

Change any option without a pointer.

## Steps

1. **Press Tab until Settings and press Enter** → the dialog opens and has the focus.
2. **Press Tab through every control** → each one has a name, a role, and a value.
3. **Change the theme and the language with the arrow keys** → the choice is announced.
4. **Press Space on Notifications** → the new state is announced and the focus stays.
5. **Press Tab until Close and press Enter** → the focus returns to the Settings button.

## Expected result

The options changed and the focus is where it started.

## Criteria

- **C1** Every control has a name, including User name and Save files to.
- **C2** The switches keep the focus while a change is saved.
- **C3** Messages below the fields are announced.
- **C4** The dialog can be closed with the keyboard, also with Escape, and returns the focus.
- **C5** Text has enough contrast in both themes.
- **C6** Right after Settings closes, the keyboard works at once. After Escape, so does a press.
