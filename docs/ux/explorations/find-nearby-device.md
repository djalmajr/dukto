# Explorations of find-nearby-device

[Flow](../flows/devices/find-nearby-device.md)

## 2026-12-23, 22:38 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `0dcf654`, real app with test data |
| Content | `src` tree `166f8ba0d2ba`, `src-tauri/src` tree `f29b3c856a68` |
| Platform | macOS, window of 600 by 600 |
| Persona | `nearby-sender` |
| Steps and time | 40 steps, 1977 s |
| End | Partial: stopped at the step limit |
| Triage | 6 findings, 2 defects confirmed, for the whole round |

Confirmed: the announcement of a new position kept the old language and stayed after the device left the list. Both are fixed after this commit. The test devices were put on the list by a script, so this round did not use the discovery of the network. The round also covered `reorder-devices`, `change-the-destination-folder`, so the steps and the findings are of all of them.
