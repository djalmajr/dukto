---
id: nearby-sender
name: Nearby sender
---

# Persona: Nearby sender

Someone who has files here and needs them on another device in the same room. Dukto has no accounts, so this role lasts as long as one send.

## Profile

- Sends a few times a week, from a computer or a phone, usually in a hurry.
- Knows the other device by its name, not by its address.
- Does not know how the network works and does not want to.
- Often stands next to the person who receives and can ask them to accept.

## How this persona judges

- **Is my device there?** The other device is in the list without any setup.
- **Is it going to the right place?** The files are clearly tied to one device before Send.
- **Did it arrive?** "1 file sent" means that the other device has everything.
- **What now?** A failure says why and offers a way to repeat without choosing the files again.

## Starting state of the device

| Item | Computer | Phone |
| --- | --- | --- |
| Installation | New, or with the settings below | New |
| User name | `Sender` | `Sender phone` |
| Destination folder | An empty folder made for the run | The default folder |
| Theme and language | System, English | System, English |
| Keep receiving, Notifications | Default of the system | Notifications not asked yet |
| Files | One small file, one file larger than 500 MB, one folder with an empty folder and an empty file | Two photos and one document |
| Other device | A second Dukto or `dukto-cli receive` on the same network | The same |

## Typical phrases

- "Where is the other computer?"
- "It says sent. Can I close this now?"
- "It failed. Do I have to pick everything again?"
