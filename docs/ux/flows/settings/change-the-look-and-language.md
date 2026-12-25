---
id: change-the-look-and-language
name: "Change the appearance and the language"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "The system uses the light theme."
---

## User goal

Read the app comfortably.

## Steps

1. In Settings, **select dark** → the whole app changes at once.
2. **Select system** → the app follows the system theme.
3. **Select Español** → every text changes, including the tray menu and the notifications.
4. **Close and open Dukto** → both choices are kept.

## Expected result

The app uses the chosen theme and language everywhere.

## Criteria

- **C1** The theme changes at once and is kept after a restart.
- **C2** With system, the app follows a change of the system theme while it is open.
- **C3** Every text exists in the three languages.
- **C4** The tray and the notifications use the language of the app.
- **C5** No text is cut or overlaps in any language at the smallest window size.
- **C6** The page declares its language, so a screen reader uses the right voice.
- **C7** On Android, the system bars have the background of the page and readable icons, with any theme of the system.
