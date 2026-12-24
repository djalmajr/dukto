# Explorations of send-from-phone-library

[Flow](../flows/send/send-from-phone-library.md)

## 2026-12-24, 02:49 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `4558951` with another service name and the internet services off, real app with test data |
| Content | `src` tree `05ecbeaf1c93`, `src-tauri/src` tree `deb3c48de477`, without the changes of the test copy |
| Platform | iPhone 17 simulator |
| Persona | `nearby-sender` |
| Steps and time | 16 steps, 1460 s |
| End | Partial: stopped at the time limit |
| Triage | 6 findings, none confirmed, for the whole round |

Choosing photos, reading the preview, sending, and dismissing worked. The tool cannot read the photo window of the system, so a script chose the photos by position. The files window had nothing to choose in the simulator. A report that a card stayed in English after a change of language was false: a fixed test shows it in Portuguese. The round also covered `change-selection-before-sending` and `send-refused-or-expired`, so the steps and the findings are of all of them.
