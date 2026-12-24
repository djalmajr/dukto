# Explorations of change-selection-before-sending

[Flow](../flows/send/change-selection-before-sending.md)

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

Removing one photo and adding another changed the list and the total. Another round on the same day reported a total that did not match the rows, but the sum of the tool was wrong. The round also covered `send-from-phone-library` and `send-refused-or-expired`, so the steps and the findings are of all of them.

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
