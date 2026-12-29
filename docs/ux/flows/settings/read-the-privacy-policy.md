---
id: read-the-privacy-policy
name: "Read the privacy policy"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "The device has a browser."
---

## User goal

Know what Dukto does with personal data.

## Steps

1. At the end of Settings, **select Privacy** → the browser opens the privacy page.
2. **Return and close Settings with Close** → the device list is shown.

## Expected result

The privacy page is open in the browser.

## Criteria

- **C1** Privacy opens the published page on every platform.
- **C2** When it cannot be opened, a message is shown below the link.
- **C3** Settings closes with Close, Escape, or a click outside, and on phones by dragging the handle.
- **C4** On Android, Back closes Settings, and never opens it again.
- **C5** A tap just after Settings closes with Close or with the handle does nothing to what was behind it, and a later tap works the first time.
