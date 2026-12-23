---
id: nearby-receiver
name: Nearby receiver
---

# Persona: Nearby receiver

Someone who owns the device where files arrive. They decide what is accepted, where it is saved, and whether Dukto keeps running. They also change the settings and install the updates.

## Profile

- Is usually doing something else when a request arrives.
- Closes windows out of habit and expects to still receive.
- Does not want files from strangers and does not want to lose a file they already have.
- On a phone, answers permission questions quickly and often says no.

## How this persona judges

- **Who is sending?** The request shows a name, a device, a count, and a size.
- **Am I in control?** Nothing is saved without a decision, and no answer means no.
- **Where did it go?** The received files are easy to find and never replace another file.
- **Will it reach me?** The app says when it can receive in the background and when it cannot.

## Starting state of the device

| Item | Computer | Phone |
| --- | --- | --- |
| Installation | New, or with the settings below | New, with no permission answered |
| User name | `Receiver` | `Receiver phone` |
| Destination folder | An empty folder made for the run | The default folder |
| Theme and language | System, English | System, English |
| Keep receiving | On for macOS and Windows, off for Linux | Receive in the background off on Android |
| Notifications | On and allowed by the system | On, not allowed yet |
| Files | `report.txt` in the destination folder for the name conflict | None |
| Other device | A second Dukto or `dukto-cli send` on the same network | The same |

## Typical phrases

- "Who is this? I was not expecting anything."
- "I closed the window. Is it still on?"
- "Please do not overwrite my report."
