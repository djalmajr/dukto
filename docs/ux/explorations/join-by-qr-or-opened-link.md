# Explorations of join-by-qr-or-opened-link

[Flow](../flows/internet/join-by-qr-or-opened-link.md)

## 2026-12-24, 15:24 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `30407a3`, debug build, real app with test data, a local invitation service, and the public relay off |
| Content | `src` tree `b65053291ea3`, `src-tauri/src` tree `a4cfa3ca6b58` |
| Platform | Linux (Omarchy, Hyprland), window of 600 by 600 on a private X display at scale 1 |
| Persona | `internet-peer` |
| Steps and time | 20 steps, 1416 s |
| End | Partial: stopped at the step limit |
| Triage | 10 findings, 1 confirmed as reported, a known gap; 6 others led to 1 accessibility defect |

A link opened from the system connected with Dukto open. The same link delivered twice connected once (C4). A link that arrived during a connection did not replace it, but the message is the general one and does not say why (C3), a known gap in the coverage map that a script confirmed.

Six findings said that a button or an opened link gave no answer. With the internet dialog open, the messages at the bottom of the window, confirmations and errors, are visible but are inside an `aria-hidden` element, so a screen reader does not get them. See [invite-by-link-or-qr](invite-by-link-or-qr.md). One of the six, a link that arrives while an invitation of this device waits, was only read in the code.

A script decoded the original image of the QR code and compared it with the copied link: the same in 3 out of 3 (C2). On a screen at scale 1 the code could not be read; see [invite-by-link-or-qr](invite-by-link-or-qr.md).

False: a folder "rejected" by nobody, because the request had waited 60 seconds without an answer, and an old name in the title bar, which is the name of this device. A text about the time limit and the single use of the code is a product decision.

The round did not cover C1 with Dukto closed or hidden, or a scan with a camera.
