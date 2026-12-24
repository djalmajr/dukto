# Explorations of change-the-destination-folder

[Flow](../flows/settings/change-the-destination-folder.md)

## 2026-12-24, 01:45 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `c0ea479` with another service name and the internet services off, and with the correction of the photos, real app with test data |
| Content | `src` tree `f3b21f848df8`, `src-tauri/src` tree `e55ea82f972f`, without the changes of the test copy |
| Platform | iPhone 17 simulator |
| Persona | Not given: the round ran without its goal by mistake |
| Steps and time | 31 steps, 3548 s |
| End | Partial: stopped at the time limit |
| Triage | 5 findings, 1 confirmed, for the whole round |

Change always failed on iPhone, because the library that Dukto uses has no folder choice there (fixed, C7). The round also covered `change-the-look-and-language` and sending photos, so the steps and the findings are of all of them.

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

Confirmed: the announcement of a new position kept the old language and stayed after the device left the list. Both are fixed after this commit. The system window was replaced, and it always gave the same folder. Choosing another folder was not explored. The round also covered `find-nearby-device`, `reorder-devices`, so the steps and the findings are of all of them.
