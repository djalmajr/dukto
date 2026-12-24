# Explorations of lose-the-internet-connection

[Flow](../flows/internet/lose-the-internet-connection.md)

## 2026-12-24, 15:20 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `30407a3`, debug build, real app with test data, a local invitation service, and the public relay off |
| Content | `src` tree `b65053291ea3`, `src-tauri/src` tree `a4cfa3ca6b58` |
| Platform | Linux (Omarchy, Hyprland), window of 600 by 600 on a private X display at scale 1 |
| Persona | `internet-peer` |
| Steps and time | 20 steps, 2004 s |
| End | Partial: stopped at the step limit |
| Triage | 7 findings, none confirmed as reported; 2 of them led to 1 accessibility defect |

The other device went silent or its app ended, with and without a transfer, while sending and while receiving. The card left or showed the failure, "Connection lost." appeared (C1), the interrupted transfer stayed as failed (C2), and a new invitation worked each time (C3). In a script, with the other device silent, the failure appeared after 30 seconds.

Two findings said that a used or an invalid link gives no message. With the internet dialog open, the messages at the bottom of the window, confirmations and errors, are visible but are inside an `aria-hidden` element, so a screen reader does not get them. See [invite-by-link-or-qr](invite-by-link-or-qr.md). Two others said that "Connection lost." stays after the failed transfer is dismissed. It was not repeated in these exact steps, but the code has no time limit for this message, a known gap in the coverage map.

The other three are product decisions: the failed transfer stays on the card after a new connection, its size leaves after a refused retry, and Try again is not available during another send.

The silence was a stopped process on the same computer, not a network that went down. The last step, about files left in the destination folder, stopped at its time limit.
