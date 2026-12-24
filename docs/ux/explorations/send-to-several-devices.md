# Explorations of send-to-several-devices

[Flow](../flows/send/send-to-several-devices.md)

## 2026-12-23, 21:11 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `0dcf654`, real app with test data |
| Content | `src` tree `166f8ba0d2ba`, `src-tauri/src` tree `f29b3c856a68` |
| Platform | macOS, window of 600 by 600 |
| Persona | `nearby-sender` |
| Steps and time | 40 steps, 1396 s |
| End | Partial: stopped at the step limit |
| Triage | 3 findings, none confirmed, for the whole round |

A device that goes silent was explored with a receiver that stops in the middle of a transfer. The connection of the computer was never turned off. The round also covered `cancel-a-send`, `send-without-network`, so the steps and the findings are of all of them.
