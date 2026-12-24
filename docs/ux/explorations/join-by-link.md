# Explorations of join-by-link

[Flow](../flows/internet/join-by-link.md)

## 2026-12-24, 14:50 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `30407a3`, debug build, real app with test data, a local invitation service, and the public relay off |
| Content | `src` tree `b65053291ea3`, `src-tauri/src` tree `a4cfa3ca6b58` |
| Platform | Linux (Omarchy, Hyprland), window of 600 by 600 on a private X display at scale 1 |
| Persona | `internet-peer` |
| Steps and time | 20 steps, 1832 s |
| End | Partial: stopped at the step limit |
| Triage | 11 findings, 4 confirmed as reported; 4 others led to 1 accessibility defect |

A valid link connected and the card showed Direct (C1, C4). Invalid text and used, canceled, and expired links did not connect (C3).

Confirmed with a script:

- While a send waits for the answer, Add files stays available in the menu of the internet card, does nothing, and gives no reason.
- After the other person selects Disconnect, this device shows "Connection lost.", still there 8 seconds later.
- A card with transfers stays in the list after the disconnection; see [transfer-and-disconnect](transfer-and-disconnect.md).
- After a failed attempt, the field still has the old invitation when the dialog opens again.

Four findings said that Connect, Copy link, and Share QR code gave no answer. With the internet dialog open, the messages at the bottom of the window, confirmations and errors, are visible but are inside an `aria-hidden` element, so a screen reader does not get them. See [invite-by-link-or-qr](invite-by-link-or-qr.md). The message of a failed connection stays (C5) and is the general one (C3): both are known gaps in the coverage map.

Not confirmed: a canceled send leaves no row on the card of the sender, and in a script the file did not arrive, unlike what the model said; and a connected card has no reorder handle, which was not checked.

The model never saw "Connecting…" (C2). The round did not cover Via server.
