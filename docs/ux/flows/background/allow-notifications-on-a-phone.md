---
id: allow-notifications-on-a-phone
name: "Allow notifications on a phone"
persona: nearby-receiver
platforms: [android, ios]
entry: "The Dukto main window"
preconditions:
  - "A new installation, where the system has not asked about notifications."
  - "Notifications are on in Dukto."
---

## User goal

Decide about notifications when they become useful.

## Steps

1. **Open Dukto** → the system does not ask anything.
2. **Complete the first transfer** → the system asks to allow notifications.
3. **Refuse** → Settings shows Notifications as off.
4. In Settings, **turn Notifications on** → "Allow notifications for Dukto in the system settings." is shown.
5. **Allow them in the system settings and return** → the switch is on and the message is gone.

## Expected result

The switch always shows what the system really allows.

## Criteria

- **C1** The system asks only after the first completed transfer.
- **C2** The question appears at most once each time the app opens, in any order of events.
- **C3** A transfer that ends with the app hidden asks when the person returns.
- **C4** The switch is on only with the choice and the permission.
- **C5** Returning from the system settings updates the switch and removes the message.
