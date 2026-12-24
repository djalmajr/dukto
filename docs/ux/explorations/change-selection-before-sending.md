# Explorations of change-selection-before-sending

[Flow](../flows/send/change-selection-before-sending.md)

## 2026-12-23, 20:53 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `0dcf654`, real app with test data |
| Content | `src` tree `166f8ba0d2ba`, `src-tauri/src` tree `f29b3c856a68` |
| Platform | macOS, window of 600 by 600 |
| Persona | `nearby-sender` |
| Steps and time | 34 steps, 1009 s |
| End | Partial: the model stopped making progress |
| Triage | 3 findings, none confirmed, for the whole round |

The model reported that Remove on the last item did nothing. A script removed it 5 times out of 5. The round also covered `send-files-from-menu`, `send-refused-or-expired`, so the steps and the findings are of all of them.
