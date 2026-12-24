# Explorations of transfer-and-disconnect

[Flow](../flows/internet/transfer-and-disconnect.md)

## 2026-12-24, 15:54 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `30407a3`, debug build, real app with test data, a local invitation service, and the public relay off |
| Content | `src` tree `b65053291ea3`, `src-tauri/src` tree `a4cfa3ca6b58` |
| Platform | Linux (Omarchy, Hyprland), window of 600 by 600 on a private X display at scale 1 |
| Persona | `internet-peer` |
| Steps and time | 20 steps, 935 s |
| End | Partial: stopped at the step limit |
| Triage | 3 findings, 2 confirmed |

Files and a folder arrived in both directions over a direct connection (C3). The device stayed in the list after a completed, a rejected, and a canceled transfer (C2). With a device connected, the internet dialog said so and offered no invitation (C7).

Confirmed with a script:

- After Disconnect, a card that has transfers stays on both devices, without its route and with its menu disabled. Without transfers, it leaves. C4 and step 6 of the flow say that it leaves, so the app or the flow has to change.
- While a send waits for the answer, Add files stays available in the menu, does nothing, and gives no reason. The model saw the same with Add folders.

A rejected request that leaves nothing on the card is the documented behavior (C3 of `reject-a-transfer`).

The round did not cover a relay (C1), a device that is also on the local network (C5), or two sends at the same moment (C6), which the test tool could not start.
