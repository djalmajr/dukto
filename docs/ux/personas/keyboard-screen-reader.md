---
id: keyboard-screen-reader
name: Keyboard and screen reader user
---

# Persona: Keyboard and screen reader user

Someone who uses Dukto only with the keyboard and a screen reader. They send, receive, and change settings like everyone else, so this persona checks the same goals through another way in.

## Profile

- Moves with Tab, Shift+Tab, the arrow keys, Enter, Space, and Escape.
- Hears names, roles, and states. A control without a name does not exist for them.
- Has 60 seconds to answer a request, the same as other people.

## How this persona judges

- **Can I reach it?** Every action works without a pointer, in a sensible order.
- **Where am I?** The focus is visible, stays inside an open dialog, and returns after it closes.
- **What is this?** Every control has a name, and the device name is part of it when there are several.
- **What changed?** Requests, results, and errors are announced, and never depend only on color.

## Starting state of the device

| Item | Value |
| --- | --- |
| Installation | New, on a computer |
| User name | `Keyboard user` |
| Destination folder | An empty folder made for the run |
| Theme and language | One run in light and one in dark, English |
| Notifications | On and allowed by the system |
| Assistive technology | VoiceOver on macOS, NVDA on Windows, Orca on Linux |
| System options | Reduced motion on in one run |
| Files | One small file |
| Other device | A second Dukto or `dukto-cli` on the same network |

## Typical phrases

- "Actions button. Actions for which device?"
- "Something opened. What is it asking me?"
- "I pressed Enter and my place is gone."
