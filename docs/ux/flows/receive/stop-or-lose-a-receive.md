---
id: stop-or-lose-a-receive
name: "Stop or lose a transfer that is arriving"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "A large transfer is arriving."
---

## User goal

Be sure that an incomplete file is not mistaken for a good one.

## Steps

1. **Select Cancel during the progress** → the transfer leaves the card.
2. **Open the destination folder** → there is no incomplete file.
3. **Receive again and turn off the network of the sending device** → the card shows "Failed", or how many files arrived, and a reason.

## Expected result

The folder has only complete files.

## Criteria

- **C1** Canceling on the receiving device leaves no incomplete file.
- **C2** A lost connection leaves no incomplete file and shows "Connection lost."
- **C3** Files that were complete before the interruption stay.
- **C4** A full disk shows "Not enough disk space." and leaves no incomplete file.
- **C5** The speed leaves the screen when no bytes come for five seconds.
- **C6** When nothing comes from the other device for about twelve seconds, the card says that it does not answer, and goes back when it is there again. A slow write to the disk on either device does not count.
- **C7** When the system ends Dukto during a transfer, the next file received in the same folder removes the incomplete file, if it has not changed for more than one hour. Newer files and files with other names stay.
- **C8** A failed transfer opens its box, also after the window was moved, and says which files were not received.
