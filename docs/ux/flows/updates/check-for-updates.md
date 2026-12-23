---
id: check-for-updates
name: "Check for updates"
persona: nearby-receiver
platforms: [macos, windows, linux]
entry: "The Dukto main window"
preconditions:
  - "The installed version is the newest one."
---

## User goal

Know whether there is a newer version.

## Steps

1. In Settings, **select Check for updates** → "Checking for updates…" is shown and the button is not available.
2. **Wait** → "You are using the latest version." is shown for a few seconds.
3. **Turn the network off and check again** → a message says that the check failed.

## Expected result

The person knows the result of the check.

## Criteria

- **C1** Only one check runs at a time.
- **C2** "You are using the latest version." appears only after a manual check.
- **C3** A check that fails says so and never says that the app is up to date.
- **C4** Phones do not show the update button.
