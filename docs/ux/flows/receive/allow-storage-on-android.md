---
id: allow-storage-on-android
name: "Allow storage access on an older Android"
persona: nearby-receiver
platforms: [android]
entry: "The Dukto main window"
preconditions:
  - "Android 10 or earlier."
  - "Dukto does not have the storage permission."
---

## User goal

Receive the first file on a phone that asks for storage access.

## Steps

1. When a request appears, **select Accept** → Android asks for storage access.
2. **Refuse it** → the request stays open with a message that explains how to allow storage.
3. **Select Accept again and allow it** → the transfer starts.

## Expected result

The file is in the destination folder.

## Criteria

- **C1** Refusing the permission keeps the request open.
- **C2** The message says how to turn storage on.
- **C3** Reject works without the permission.
