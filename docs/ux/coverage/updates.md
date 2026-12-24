# Coverage: Updates

See [how to read this map](README.md).

## update-an-old-android-webview

[Update an old Android WebView](../flows/updates/update-an-old-android-webview.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | gap | e2e |  |  | Start on an emulator with an old WebView. |
| C2 | gap | e2e |  |  | Compare versions 86, 87, and 108. |

## check-for-updates

[Check for updates](../flows/updates/check-for-updates.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/helpers/app-update-controller.test.ts` | `deduplicates startup and manual checks while surfacing the result` |  |
| C2 | test | contract | `src/routes/-components/settings/settings-modal.test.ts` | `shows the latest-version result as a transient toast only after a manual check` |  |
| C2 | gap | e2e |  |  | Compare a startup check and a manual one. |
| C3 | test | unit | `src/helpers/app-update-controller.test.ts` | `keeps startup failures silent and explains a missing release feed on manual check` | Only the controller |
| C3 | gap | unit |  |  | src/stores/app-updates.ts turns every failure into no update, so the controller never sees it and the app says it is up to date. |
| C4 | gap | e2e |  |  | Open Settings with a phone platform. |

## install-an-update

[Download and install an update](../flows/updates/install-an-update.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/helpers/app-update-controller.test.ts` | `deduplicates startup and manual checks while surfacing the result` | The state |
| C1 | gap | e2e |  |  | Read the dialog with and without notes. |
| C2 | test | unit | `src/helpers/app-update-controller.test.ts` | `keeps a manual download running behind incoming requests and resumes at complete progress` |  |
| C2 | test | unit | `src/helpers/app-update-controller.test.ts` | `keeps unknown download size indeterminate after successful completion` |  |
| C3 | test | unit | `src/helpers/app-update-controller.test.ts` | `uses failure text instead of a completed label when download fails` | Only the label |
| C3 | gap | unit |  |  | Reject the download, retry, and check the state. |
| C4 | test | unit | `src/helpers/app-update-controller.test.ts` | `surfaces install errors and allows another explicit installation attempt` |  |
| C5 | test | unit | `src/helpers/app-update-controller.test.ts` | `keeps the transfer gate closed and blocks dismissal when relaunch fails after install` |  |
| C6 | test | rust | `src-tauri/src/commands/updater.rs` | `an_update_signed_with_another_key_is_refused` | The key of the published app |
| C6 | test | rust | `src-tauri/src/commands/updater.rs` | `an_update_that_changed_after_the_signature_is_refused` |  |

## postpone-an-update

[Postpone an update because of a transfer](../flows/updates/postpone-an-update.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/helpers/app-update-controller.test.ts` | `defers an automatic update prompt while the incoming-transfer dialog owns focus` |  |
| C1 | test | unit | `src/helpers/app-update-controller.test.ts` | `waits to present a manual check result until the incoming request is answered` |  |
| C2 | test | rust | `src-tauri/src/transfer/cancellation.rs` | `update_waits_for_transfers_then_blocks_new_work_until_released` |  |
| C2 | test | unit | `src/helpers/app-update-controller.test.ts` | `retains the downloaded update when active transfers block installation and retries the same package` |  |
| C3 | test | rust | `src-tauri/src/transfer/cancellation.rs` | `update_and_transfer_registration_cannot_both_win` |  |
| C4 | test | unit | `src/helpers/app-update-controller.test.ts` | `does not reopen an update prompt dismissed with Later after an incoming request` |  |
| C5 | gap | unit |  |  | Check the message for the error of TransferRegistry::register. |
