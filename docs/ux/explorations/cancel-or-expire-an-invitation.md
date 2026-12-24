# Explorations of cancel-or-expire-an-invitation

[Flow](../flows/internet/cancel-or-expire-an-invitation.md)

## 2026-12-24, 14:50 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `30407a3`, debug build, real app with test data, a local invitation service, and the public relay off |
| Content | `src` tree `b65053291ea3`, `src-tauri/src` tree `a4cfa3ca6b58` |
| Platform | Linux (Omarchy, Hyprland), window of 600 by 600 on a private X display at scale 1 |
| Persona | `internet-peer` |
| Steps and time | 19 steps, 2068 s |
| End | Complete: the model ended the round |
| Triage | 3 findings, none confirmed as reported; 2 of them led to 1 accessibility defect |

A canceled link and an expired link did not connect, a new invitation worked, and a connected device stayed connected after the limit (C1, C2, C4). The model tried a join next to the cancel and next to the limit, and both devices agreed each time (C5), but its looks at the screen were up to 100 seconds apart, so this is not a test of the race.

The model reported that the invitation expires without a message. This was false: a script saw "Invitation expired" after 300 seconds, for 30 seconds, 3 times out of 3, and then Create invite (C3). The other two findings said that a link gives no message. With the internet dialog open, the messages at the bottom of the window, confirmations and errors, are visible but are inside an `aria-hidden` element, so a screen reader does not get them. See [invite-by-link-or-qr](invite-by-link-or-qr.md). Two steps stopped at their time limit, and later steps repeated their subject.
