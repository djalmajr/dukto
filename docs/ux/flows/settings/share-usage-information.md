---
id: share-usage-information
name: "Share usage information"
persona: nearby-receiver
platforms: [macos, windows, linux, android, ios]
entry: "The Dukto main window"
preconditions:
  - "The usage-information list has a version the person has not answered."
---

## User goal

Decide whether Dukto may count how it is used, and change that choice later.

## Steps

1. **Open Dukto** → the question appears once the startup check ends, after any incoming request and update notice.
2. **Choose No, thanks or Share** → the answer is saved for the present list version.
3. **Open Settings** → the switch below the background row shows the saved answer.

## Expected result

The question and the switch always agree, and a newer list asks again without losing an older acceptance.

## Criteria

- **C1** The answer is saved for the present list version, and a failed save changes nothing.
- **C2** The question appears once, after the startup check, with incoming requests and the update dialog first.
- **C3** Escape and Back answer no; an outside press does not answer.
- **C4** A failed save keeps the dialog with the operation message, and the buttons stay blocked while saving.
- **C5** The list reads as a table on a computer and as one column with the reason below each item on a phone.
- **C6** The title, its text, and the buttons stay in view; only the middle scrolls.
- **C7** The privacy link in the note opens the policy and does not answer.
- **C8** The switch shows the saved answer, also after a failure, and is unavailable while the value is unknown.
- **C9** When the list grows, the person who accepted an older version is asked again and the older acceptance stays until the new answer.
- **C10** The choice is saved and shown again when the page loads again.
- **C11** A press that began before the question appears, or in its first reading time, does not answer it.
- **C12** An answer takes away exactly one history step, and Back on a phone answers no.
- **C13** Saving an answer never loses a change of another setting made at the same time, and a failed save changes nothing.
- **C14** While saving, the buttons stay blocked without taking the focus; after a failure the focus stays inside the dialog.
