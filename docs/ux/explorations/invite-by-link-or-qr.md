# Explorations of invite-by-link-or-qr

[Flow](../flows/internet/invite-by-link-or-qr.md)

## 2026-12-24, 14:49 (UTC-3)

| Field | Value |
| --- | --- |
| App | Commit `30407a3`, debug build, real app with test data, a local invitation service, and the public relay off |
| Content | `src` tree `b65053291ea3`, `src-tauri/src` tree `a4cfa3ca6b58` |
| Platform | Linux (Omarchy, Hyprland), window of 600 by 600 on a private X display at scale 1 |
| Persona | `internet-peer` |
| Steps and time | 20 steps, 1140 s |
| End | Partial: stopped at the step limit |
| Triage | 5 findings, 1 confirmed as reported; the other 4 led to 1 accessibility defect |

The other device joined by link, the dialog closed, and the card appeared (C4), also with the dialog closed while the invitation waited. Four findings said that Copy link, Share QR code, and Connect gave no answer. A script showed that the messages exist, such as "Invitation link copied" and "QR code copied as an image", and that the clipboard had the link and the image. The model reads the accessibility tree, and there it found a real defect. With the internet dialog open, the messages at the bottom of the window, confirmations and errors, are visible but are inside an `aria-hidden` element, so a screen reader does not get them.

The confirmed finding is about a disconnected card that stays in the list; see [transfer-and-disconnect](transfer-and-disconnect.md).

The triage found one more defect, which the model did not report. At scale 1, the QR code has 125 modules, with its margin, in 140 pixels. Two decoders read none of 4 invitations from the captured screen. With the image drawn at the size of a screen at scale 1.5 or 2, one of them read it. This was not tried with the camera of a phone.

The round did not cover C5 or a canceled share sheet.
