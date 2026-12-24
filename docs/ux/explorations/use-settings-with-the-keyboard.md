# Explorations of use-settings-with-the-keyboard

[Flow](../flows/accessibility/use-settings-with-the-keyboard.md)

## 2026-12-23, 23:57 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `8f870ba`, real app with test data |
| Content | `src` tree `894edf71a295`, `src-tauri/src` tree `e55ea82f972f` |
| Platform | macOS, window of 600 by 600 |
| Persona | `keyboard-screen-reader` |
| Steps and time | 20 steps, 1862 s |
| End | Partial: stopped at the step limit |
| Triage | 6 findings, none confirmed, for the whole round |

With a newer version of the tool, Tab and Shift+Tab reached every control in the order of the screen, and the focus was never lost. The keys came from the tool, not from a real keyboard. The round also covered `send-with-the-keyboard`, so the steps and the findings are of all of them.

## 2026-12-23, 18:02 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `515e6ed`, real app with test data |
| Content | `src` tree `d8341d0ff398`, `src-tauri/src` tree `5d8f2ac8fefa` |
| Platform | macOS, window of 600 by 600 |
| Persona | `keyboard-screen-reader` |
| Steps and time | 20 steps, 902 s |
| End | Partial: stopped at the step limit |
| Triage | 12 findings, 2 confirmed, for the whole round |

The message about an empty name stayed after a valid name was typed (fixed, C5 of change-the-device-name). Reports that Tab does not reach some buttons were false, because the tool of that version simulated Tab in a different way from a browser. Escape now closes Settings, which was a product decision. The round also covered `answer-with-the-keyboard`, so the steps and the findings are of all of them.
