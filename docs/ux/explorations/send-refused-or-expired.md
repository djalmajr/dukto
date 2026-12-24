# Explorations of send-refused-or-expired

[Flow](../flows/send/send-refused-or-expired.md)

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

The model reported that Remove on the last item did nothing. A script removed it 5 times out of 5. The refusal was explored. The expiration was not: the test receiver that never answers has no limit of 60 seconds, unlike the app. The round also covered `send-files-from-menu`, `change-selection-before-sending`, so the steps and the findings are of all of them.
