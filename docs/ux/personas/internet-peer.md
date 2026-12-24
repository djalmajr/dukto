---
id: internet-peer
name: Internet peer
---

# Persona: Internet peer

Someone who exchanges files with a person on another network, through an invitation. The same persona creates the invitation in one run and joins with it in another, because the app gives both sides the same abilities once they are connected.

## Profile

- Talks to the other person by phone or chat while connecting.
- Sends the link in a chat, or shows the QR code in a video call.
- Worries about who else could use the link.
- Does not know what a relay is.

## How this persona judges

- **Is it simple to explain?** The other person can join with one link or one scan.
- **Is it private?** The invitation works once and for a short time.
- **Are we connected?** The other device is in the list, by name.
- **Is it over?** Disconnect ends the connection on both sides.

## Starting state of the device

| Item | Inviter | Joiner |
| --- | --- | --- |
| Installation | New | New |
| User name | `Inviter` | `Joiner` |
| Destination folder | An empty folder made for the run | An empty folder made for the run |
| Theme and language | System, English | System, English |
| Network | With internet access | A different network with internet access |
| Invitation | None | The link or the QR code of the inviter |
| Files | One small file and one folder | One small file |

An automated run must use its own relay and invitation service, or a stand-in for the native side. It must not use the public service.

## Typical phrases

- "I sent you a link. Did it open?"
- "It says expired. Can you make another one?"
- "Relay? Is that bad?"
