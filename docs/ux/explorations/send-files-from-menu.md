# Explorations of send-files-from-menu

[Flow](../flows/send/send-files-from-menu.md)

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

Files, folders, empty folders, and canceling the windows of the system worked. A report that a sent file kept a progress bar without a value was false: the bar says 100. A tap on a card that should scroll the list may move the card, which is not confirmed. The round also covered `send-from-phone-library`, `send-refused-or-expired`, and `read-the-privacy-policy`, so the steps and the findings are of all of them.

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

The model reported that Remove on the last item did nothing. A script removed it 5 times out of 5. The round also covered `change-selection-before-sending`, `send-refused-or-expired`, so the steps and the findings are of all of them.
