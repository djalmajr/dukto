---
id: keep-both-files-with-the-same-name
name: "Keep both files when names are equal"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "Two devices run compatible Dukto versions on the same local network."
  - "The destination folder already has report.txt."
---

## User goal

Receive a file without losing the one that was there.

## Steps

1. **Accept a file named report.txt** → the transfer ends with "1 file received".
2. **Open the destination folder** → report.txt is unchanged and report (1).txt has the new content.

## Expected result

Both files exist with their own content.

## Criteria

- **C1** The existing file is not changed.
- **C2** The new file gets the next free number.
- **C3** Two transfers that finish together never replace each other.
- **C4** Conflicts inside received folders behave the same over the internet.
- **C5** Names that are invalid on the receiving system are changed without joining two different files.
- **C6** The card shows the name that the file was saved with.
