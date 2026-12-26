---
id: send-refused-or-expired
name: "See that a send was refused or expired"
persona: nearby-sender
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "The other person will not accept."
---

## User goal

Understand why the files were not sent and what to do next.

## Steps

1. **Send a file and wait while the other person selects Reject** → the card shows "Failed" and "Transfer rejected or expired."
2. **Select Try again** → the same file waits for confirmation again.
3. **Do nothing on the other device for 60 seconds** → the same message returns.
4. **Select Dismiss** → the card has no transfer.

## Expected result

The sender knows that no file was delivered and can repeat or dismiss.

## Criteria

- **C1** A refusal shows "Failed" with "Transfer rejected or expired."
- **C2** No answer for 60 seconds has the same result as a refusal.
- **C3** Try again sends the same files to the same device, in an open box that replaces the failed one.
- **C4** A failed transfer has a red border and red text with enough contrast.
- **C5** The second half of a double tap on Dismiss does nothing to the transfer that takes its place.
