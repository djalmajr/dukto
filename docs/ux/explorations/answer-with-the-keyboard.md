# Explorations of answer-with-the-keyboard

[Flow](../flows/accessibility/answer-with-the-keyboard.md)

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

The end of a receive was not announced (fixed, C5). The round proves little about the path of the focus, because the tool of that version simulated Tab in a different way from a browser. The round also covered `use-settings-with-the-keyboard`, so the steps and the findings are of all of them.
