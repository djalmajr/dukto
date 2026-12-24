# Explorations of confirm-a-pairing-code

[Flow](../flows/internet/confirm-a-pairing-code.md)

## 2026-12-24, 15:08 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `30407a3`, debug build, real app with test data, a local invitation service, and the public relay off |
| Content | `src` tree `b65053291ea3`, `src-tauri/src` tree `a4cfa3ca6b58` |
| Platform | Linux (Omarchy, Hyprland), window of 600 by 600 on a private X display at scale 1 |
| Persona | `internet-peer` |
| Steps and time | 17 steps, 2013 s |
| End | Complete: the model ended the round, with its last step failed |
| Triage | 6 findings, 2 confirmed as reported; 1 other led to 1 accessibility defect |

The other device gave the internal form of the invitation, because the app shows no other way to the code field (C3, a known gap in the coverage map). The right code connected and a wrong code did not (C2).

Confirmed with a script: after Connect, the dialog has no way to give up. The field is read-only, Create invite is gone, and the state is the same after the dialog closes and opens again. After a wrong code, the right code of the same invitation did not connect either. The invitation also stays in the field when the dialog opens again.

A finding said that a wrong code gives no message. With the internet dialog open, the messages at the bottom of the window, confirmations and errors, are visible but are inside an `aria-hidden` element, so a screen reader does not get them. See [invite-by-link-or-qr](invite-by-link-or-qr.md). The message stays until the next action, also a known gap. A field that accepts nine digits was false: with typed text it stops at 8 and refuses letters (C1).

The last step could not use a new invitation, because the dialog still had the old one.
