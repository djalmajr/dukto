---
id: send-without-network
name: "Send without a network and try again"
persona: nearby-sender
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "A device is in the list and one file is selected for it."
  - "The network of this device can be turned off."
---

## User goal

Recover from a network failure without selecting the files again.

## Steps

1. **Turn the network off and select Send** → within about 30 seconds the card shows "Failed" and a reason.
2. **Select Try again twice, fast** → only one new transfer starts.
3. **Turn the network on and wait for the device** → Try again is offered again.
4. **Select Try again and accept on the other device** → the file is sent.

## Expected result

The file arrives without a new selection.

## Criteria

- **C1** A device that does not answer ends as "Failed" with a reason, not in an endless wait.
- **C2** A device with an old address is reached through the address that works.
- **C3** Two fast selections of Try again start one send.
- **C4** A retry that cannot start keeps the failed entry and its files.
- **C5** A connection that drops during the transfer shows "Failed" on both devices.
- **C6** Try again is not offered while the device is away.
- **C7** When nothing comes from the other device for about twelve seconds during the transfer, the card says that it does not answer, and goes back when it is there again. A slow write to the disk on either device does not count.
