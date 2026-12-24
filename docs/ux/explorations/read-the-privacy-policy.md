# Explorations of read-the-privacy-policy

[Flow](../flows/settings/read-the-privacy-policy.md)

## 2026-12-24, 03:37 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `3bc3faf` with the internet services off, real app with test data |
| Content | `src` tree `eea717ebca2c`, `src-tauri/src` tree `deb3c48de477`, without the changes of the test copy |
| Platform | Android 16 emulator |
| Persona | `nearby-sender` |
| Steps and time | 34 steps, 1420 s |
| End | Partial: stopped at the time limit |
| Triage | 9 findings, 2 confirmed, for the whole round |

After a visit to Settings, Back on the list opened Settings again (fixed, C4). The checks of that report found another defect: Back on the list ended Dukto with an error, and stopped receiving in the background (fixed, C7 of receive-in-background-on-android). Back does not close the actions menu, and leaves the app instead. The round also covered `send-files-from-menu`, `send-from-phone-library`, and `send-refused-or-expired`, so the steps and the findings are of all of them.
