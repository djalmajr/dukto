# Coverage: Accessibility

See [how to read this map](README.md).

## send-with-the-keyboard

[Send files with the keyboard and a screen reader](../flows/accessibility/send-with-the-keyboard.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | contract | `src/routes/-components/peers/peer-card-hostname-contract.test.ts` | `formats the hostname used by the accessible actions label` |  |
| C1 | gap | e2e |  |  | Read the name in the accessibility tree. |
| C2 | test | contract | `src/routes/-components/peers/peer-card-hostname-contract.test.ts` | `activates file actions by pointer or keyboard without forwarding the gesture to the host` |  |
| C2 | gap | e2e |  |  | Open, move, choose, and close with keys only. |
| C3 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `send-with-the-keyboard: the focus stays in the card when the used button leaves it` | Not Try again, or a card that leaves with its last transfer |
| C3 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `send-with-the-keyboard: the focus goes to the summary of a transfer that ends, which stays open` | When a transfer ends |
| C4 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `send-with-the-keyboard: each device announces only its own chosen files` | Only the files |
| C4 | gap | e2e |  |  | Read the announcement of each state of a send. |
| C5 | gap | e2e |  |  | Read each state as text in the accessibility tree. |

## answer-with-the-keyboard

[Answer a request with the keyboard and a screen reader](../flows/accessibility/answer-with-the-keyboard.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `answer-with-the-keyboard: the dialog takes the focus and keeps it until the answer` |  |
| C2 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `answer-with-the-keyboard: the dialog takes the focus and keeps it until the answer` |  |
| C3 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `answer-with-the-keyboard: the dialog takes the focus and keeps it until the answer` | From the first Tab to the answer |
| C3 | test | unit | `src/components/ui/dialog-focus.test.ts` | `each dialog returns the focus to what had it before` | Only the choice of the control |
| C3 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `answer-with-the-keyboard: Shift+Tab as the first key goes to Accept` |  |
| C3 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `answer-with-the-keyboard: the focus returns to the control from before the request` |  |
| C3 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `answer-with-the-keyboard: a request over Settings takes the focus and gives it back` |  |
| C4 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `answer-with-the-keyboard: an answer that fails is announced` |  |
| C5 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `answer-with-the-keyboard: each state of the transfer is announced, without the speed` | With events that the test creates |
| C5 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `answer-with-the-keyboard: the end of a receive is announced` |  |
| C5 | gap | e2e |  |  | End a receive while Settings or another request is open. The page behind a dialog is hidden from screen readers. |

## use-settings-with-the-keyboard

[Use Settings with the keyboard and a screen reader](../flows/accessibility/use-settings-with-the-keyboard.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `use-settings-with-the-keyboard: fields and groups are named after their labels, and closing returns the focus` | The text fields and the groups |
| C1 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `use-settings-with-the-keyboard: Tab reaches every control and Enter on Close closes the dialog` | The other controls |
| C2 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `use-settings-with-the-keyboard: arrows and Space change options without losing the focus` | After the change is saved |
| C2 | gap | e2e |  |  | Hold the reply and read the active element. |
| C3 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `use-settings-with-the-keyboard: the message for an empty name is announced` | Only this message |
| C3 | gap | e2e |  |  | Cause each of the other messages and find its live region. |
| C4 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `use-settings-with-the-keyboard: Tab reaches every control and Enter on Close closes the dialog` | Only that it closes |
| C4 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `use-settings-with-the-keyboard: Escape closes the dialog and returns the focus` |  |
| C4 | test | unit | `src/components/ui/dialog-focus.test.ts` | `each dialog returns the focus to what had it before` | Only the choice of the control |
| C4 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `use-settings-with-the-keyboard: fields and groups are named after their labels, and closing returns the focus` |  |
| C4 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `use-settings-with-the-keyboard: a click that does not focus the button still gets the focus back` | Opened with a click |
| C5 | gap | e2e |  |  | Run a contrast check on every dialog. |
| C6 | test | e2e | `tests/e2e/double-tap.e2e.ts` | `use-settings-with-the-keyboard: Enter just after a tap closes Settings opens it again, with the focus` |  |
| C6 | test | e2e | `tests/e2e/double-tap.e2e.ts` | `use-settings-with-the-keyboard: a press just after Escape works at once` |  |
| C6 | test | unit | `src/components/ui/press-guard.test.ts` | `the keyboard and a screen reader work right after a layer closes` | A screen reader sends a click without a pointer |

## reorder-with-the-keyboard

[Reorder devices with the keyboard](../flows/accessibility/reorder-with-the-keyboard.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-helpers/peer-order.test.ts` | `moves up and down, without duplicating IDs` | Only the calculation |
| C1 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `reorder-with-the-keyboard: each move keeps the focus and says the new position` |  |
| C2 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `reorder-with-the-keyboard: each move keeps the focus and says the new position` |  |
| C3 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `reorder-with-the-keyboard: each move keeps the focus and says the new position` | The text, not a real screen reader |
