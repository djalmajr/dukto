# Explorations of reject-a-transfer

[Flow](../flows/receive/reject-a-transfer.md)

## 2026-12-23, 16:36 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `515e6ed`, real app with test data |
| Content | `src` tree `d8341d0ff398`, `src-tauri/src` tree `5d8f2ac8fefa` |
| Platform | macOS, window of 600 by 600 |
| Persona | `nearby-receiver` |
| Steps and time | 20 steps, 678 s |
| End | Partial: stopped at the step limit |
| Triage | 5 findings, none confirmed, for the whole round |

Two reports of a refused request shown as received were false: the cards belonged to earlier transfers. The round also covered `accept-a-transfer`, `answer-several-requests`, so the steps and the findings are of all of them.
