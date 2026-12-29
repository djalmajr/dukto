---
id: find-nearby-device
name: "Find a nearby device"
persona: nearby-sender
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Dukto is open on this device."
  - "No other device on the network runs Dukto at the start."
---

## User goal

See the other device in the list without typing an address.

## Steps

1. In the empty list, **read the message** → "No devices found" and one line of help are shown.
2. **Open Dukto on the second device** → its card appears with its name, host name, and platform icon.
3. **Close Dukto on the second device** → its card leaves the list.
4. On an iPhone or iPad where the person did not allow the local network, **read the empty list** → "Allow access to the local network" is shown, with an Open settings button.
5. **Select Open settings, turn on Local Network, and go back to Dukto** → the message leaves and the devices appear.

## Expected result

The list shows only the devices that can receive now.

## Criteria

- **C1** The empty list shows "No devices found" and the hint about the same network.
- **C2** A device that opens Dukto appears with its name and platform, also when it was already there before this app opened.
- **C3** A device that closes Dukto leaves the list, and one that restarts stays.
- **C4** This device never appears in its own list.
- **C5** The host name is shown without the ".local" suffix.
- **C6** Any order of found, removed, and returned events leaves exactly the devices that are present.
- **C7** When iOS refuses the local network, the empty list says so instead of "No devices found". Before the person answers the question of the system, and on other systems, nothing changes.
- **C8** Open settings opens the page of Dukto in the settings of the system, once on a double tap, and a failure shows a message.
- **C9** After the person allows the local network, the message leaves and the devices appear without opening Dukto again.
- **C10** With a device in the list, nearby or by invitation, the message is not shown.
