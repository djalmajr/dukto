---
id: update-an-old-android-webview
name: "Update an old Android WebView"
persona: nearby-receiver
platforms: [android]
entry: "The Dukto main window"
preconditions:
  - "Android System WebView is older than version 108."
---

## User goal

Understand why the app looks wrong or empty.

## Steps

1. **Open Dukto** → a system dialog names the WebView, its version, and the version that is needed.
2. **Select Update** → the store opens on the WebView page and the dialog stays.
3. **Return without updating** → with version 87 or later the app can continue; with an older one it can only close.

## Expected result

The person updates the WebView and Dukto works.

## Criteria

- **C1** The dialog appears before the page, which may be empty.
- **C2** Continue is offered only when the page can work.
