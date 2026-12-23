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
| C3 | gap | e2e |  |  | Follow the active element through a whole send. |
| C4 | gap | e2e |  |  | The state text of a transfer is not in a live region today. |
| C5 | gap | e2e |  |  | Read each state as text in the accessibility tree. |

## answer-with-the-keyboard

[Answer a request with the keyboard and a screen reader](../flows/accessibility/answer-with-the-keyboard.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | gap | e2e |  |  | Emit a request and read the active element and its description. |
| C2 | gap | e2e |  |  | The sender is outside the title and the description today. |
| C3 | gap | e2e |  |  | Press Tab through the dialog and answer. |
| C4 | gap | e2e |  |  | Make respond_transfer fail and find the alert. |

## use-settings-with-the-keyboard

[Use Settings with the keyboard and a screen reader](../flows/accessibility/use-settings-with-the-keyboard.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | gap | e2e |  |  | The two text fields have a paragraph above them instead of a label today. |
| C2 | gap | e2e |  |  | Hold the reply and read the active element. |
| C3 | gap | e2e |  |  | Cause each message and find its live region. |
| C4 | gap | e2e |  |  | Close with Tab and Enter. Escape does not close Settings today. |
| C5 | gap | e2e |  |  | Run a contrast check on every dialog. |

## reorder-with-the-keyboard

[Reorder devices with the keyboard](../flows/accessibility/reorder-with-the-keyboard.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-helpers/peer-order.test.ts` | `moves up and down, without duplicating IDs` | Only the calculation |
| C1 | gap | e2e |  |  | Press the keys and read the order. |
| C2 | gap | e2e |  |  | Read the active element after the move. |
| C3 | gap | e2e |  |  | Read the live region after the move. |
