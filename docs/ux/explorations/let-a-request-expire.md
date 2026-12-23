# Explorations of let-a-request-expire

[Flow](../flows/receive/let-a-request-expire.md)

## 2026-12-23, 17:36 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `515e6ed`, real app with test data |
| Content | `src` tree `d8341d0ff398`, `src-tauri/src` tree `5d8f2ac8fefa` |
| Platform | macOS, window of 600 by 600 |
| Persona | `nearby-receiver` |
| Steps and time | 20 steps, 603 s |
| End | Partial: stopped at the step limit |
| Triage | 3 findings, none confirmed, for the whole round |

No request reached 60 seconds in the round. A separate script covered it, with Settings open: the dialog left at 60.0 s, the sender got a refusal, and nothing was saved.
