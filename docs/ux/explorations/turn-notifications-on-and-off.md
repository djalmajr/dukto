# Explorations of turn-notifications-on-and-off

[Flow](../flows/settings/turn-notifications-on-and-off.md)

## 2026-12-23, 16:47 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `515e6ed`, real app with test data |
| Content | `src` tree `d8341d0ff398`, `src-tauri/src` tree `5d8f2ac8fefa` |
| Platform | macOS, window of 600 by 600 |
| Persona | `nearby-receiver` |
| Steps and time | 19 steps, 594 s |
| End | Complete: the goal was covered |
| Triage | 3 findings, 1 confirmed, for the whole round |

A report that the option always says "on" was false: the tool read the fixed value of the checkbox, not its state. The round also covered `turn-background-receiving-on-and-off`, `change-the-device-name`, `change-the-look-and-language`, so the steps and the findings are of all of them.
