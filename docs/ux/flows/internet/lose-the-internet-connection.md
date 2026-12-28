---
id: lose-the-internet-connection
name: "Lose the internet connection"
persona: internet-peer
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices are connected by an invitation and a transfer is running."
---

## User goal

Understand that the connection ended and connect again.

## Steps

1. **Turn off the network of the other device** → the internet card leaves and "Connection lost." is shown.
2. **Select Add device over the internet** → Create invite is offered again.

## Expected result

The person knows that the transfer did not end and can start a new invitation.

## Criteria

- **C1** The card leaves and "Connection lost." is shown.
- **C2** The interrupted transfer stays visible as failed.
- **C3** A new invitation works after a failure.
- **C4** A network that returns within 90 seconds does not end the connection, and the transfer continues.
