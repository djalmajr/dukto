# Explorations of send-refused-or-expired

[Flow](../flows/send/send-refused-or-expired.md)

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

The refusal, its reason, and Try again worked, with several files and with folders. A report about a request that never expires was false: the tool canceled it after 20 seconds. The size in a failed card is a product decision. The round also covered `send-files-from-menu`, `send-from-phone-library`, and `read-the-privacy-policy`, so the steps and the findings are of all of them.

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

The refusal showed the failure and its reason, and Try again worked. A report that a request never expires was false: the 60-second limit is in the app that receives, and the test device was the command line, which waits up to 5 minutes. The round did not cover C2. A fixed test did, later: with a test device that refuses after 60 seconds, as the app does, the iPhone showed the failure at 60 seconds. Two requests for more detail in a failed card, its size and which of the two reasons, are product decisions. The round also covered `send-from-phone-library` and `change-selection-before-sending`, so the steps and the findings are of all of them.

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
