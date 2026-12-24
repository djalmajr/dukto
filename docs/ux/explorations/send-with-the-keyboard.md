# Explorations of send-with-the-keyboard

[Flow](../flows/accessibility/send-with-the-keyboard.md)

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

With a newer version of the tool, Tab and Shift+Tab reached every control in the order of the screen, and the focus was never lost. The keys came from the tool, not from a real keyboard. The round also covered `use-settings-with-the-keyboard`, so the steps and the findings are of all of them.

## 2026-12-23, 21:54 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `0dcf654`, real app with test data |
| Content | `src` tree `166f8ba0d2ba`, `src-tauri/src` tree `f29b3c856a68` |
| Platform | macOS, window of 600 by 600 |
| Persona | `keyboard-screen-reader` |
| Steps and time | 39 steps, 2642 s |
| End | Finished |
| Triage | 24 findings, 3 defects confirmed, for the whole round |

Confirmed with a script: the focus was lost after a button of the card was used, the chosen files were not announced, and the announcement of a new position kept the old language. All are fixed after this commit. The model said that the Tab key never moves the focus. That was a limit of the older tool that sent the keys: see the round above. The round also covered `reorder-with-the-keyboard`, so the steps and the findings are of all of them.
