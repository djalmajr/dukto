# Coverage: Send

See [how to read this map](README.md).

## send-files-from-menu

[Send files from the device menu](../flows/send/send-files-from-menu.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/helpers/send-item-picker.test.ts` | `platform pickers preserve mobile files and expose native media libraries` |  |
| C1 | test | contract | `src/routes/-components/peers/peer-card-hostname-contract.test.ts` | `omits folder selection on iOS while preserving it on supported platforms` |  |
| C2 | test | unit | `src/routes/-helpers/selection.test.ts` | `accumulates separate additions, keeps folders and distinguishes same names in different paths` |  |
| C2 | test | rust | `src-tauri/src/commands/mod.rs` | `resolve_metadata_mixed` |  |
| C2 | gap | e2e |  |  | Pick files and read the count and the size on the card. |
| C3 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` | Checks the state, not the text |
| C4 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` |  |
| C4 | test | rust | `src-tauri/tests/transfer_e2e.rs` | `progress_callback_reports_correct_values` |  |
| C4 | test | contract | `src/routes/-components/peers/peer-card-hostname-contract.test.ts` | `renders every selected item with independent progress for both directions` |  |
| C5 | test | rust | `src-tauri/tests/transfer_e2e.rs` | `sender_requires_receiver_receipt` |  |
| C5 | test | rust | `src-tauri/src/transfer/receiver.rs` | `large_file_roundtrip_confirms_every_byte_after_acceptance` |  |
| C6 | test | rust | `src-tauri/tests/transfer_e2e.rs` | `folder_transfer_preserves_structure` |  |
| C7 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` |  |
| C8 | test | unit | `src/helpers/native-error.test.ts` | `native failures map to actionable translation keys` | Only the message |
| C8 | gap | unit |  |  | Make send_to_peer fail and check that the selection remains and the message can be dismissed. |
| C9 | test | e2e | `tests/e2e/double-tap.e2e.ts` | `send-files-from-menu: the second half of a double tap on the menu does not press the device behind it` |  |
| C10 | test | unit | `src/helpers/menu-step.test.ts` | `Back never opens a menu that was closed` | The history step |
| C10 | test | e2e | `tests/e2e/phone.e2e.ts` | `send-files-from-menu: Back closes the card menu and stays on the page` |  |
| C10 | test | e2e | `tests/e2e/phone.e2e.ts` | `send-files-from-menu: Back after a menu closed by an item does not open it again` |  |
| C10 | test | e2e | `tests/e2e/phone.e2e.ts` | `send-files-from-menu: Back after a tap outside the menu does not open it again` |  |
| C10 | test | e2e | `tests/e2e/phone.e2e.ts` | `send-files-from-menu: Settings opened right after a menu closes closes with one Back` |  |
| C10 | test | e2e | `tests/e2e/phone.e2e.ts` | `send-files-from-menu: Forward onto an old menu step does not open the menu` |  |
| C10 | test | e2e | `tests/e2e/phone.e2e.ts` | `send-files-from-menu: a device that leaves with its menu open takes the step away` |  |
| C11 | test | e2e | `tests/e2e/phone.e2e.ts` | `send-files-from-menu: chosen files sit above the transfers and Send is whole on a phone` |  |
| C11 | test | e2e | `tests/e2e/phone.e2e.ts` | `send-files-from-menu: a card below the fold scrolls just enough to show Send` |  |
| C12 | test | e2e | `tests/e2e/keyboard.e2e.ts` | `send-files-from-menu: the action of a screen reader opens the card menu and chooses an item` | A click with no pointer, like the one that macOS sends |

## send-by-drag-and-drop

[Send files by dropping them on a device](../flows/send/send-by-drag-and-drop.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-helpers/file-drop-position.test.ts` | `Retina Mac keeps the cursor over host 2 instead of halving its coordinates` |  |
| C1 | test | unit | `src/routes/-helpers/file-drop-position.test.ts` | `Windows physical pixels still convert to viewport coordinates` |  |
| C1 | test | unit | `src/routes/-helpers/file-drop-position.test.ts` | `Linux lab coordinates retain their existing conversion` |  |
| C2 | gap | e2e |  |  | Emit the drag events over two cards. The fixture tests/ui/file-drop-position.html covers it only by hand. |
| C3 | gap | e2e |  |  | Drop in the empty area and over a card of a device that left. |

## send-from-phone-library

[Send photos and videos from a phone](../flows/send/send-from-phone-library.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/helpers/send-item-picker.test.ts` | `platform pickers preserve mobile files and expose native media libraries` |  |
| C1 | test | contract | `src/helpers/android-media-picker-contract.test.ts` | `Android media selection uses the native multi-select photo picker` |  |
| C1 | gap | e2e |  |  | Pick two photos on a real phone or an emulator. |
| C2 | gap | unit |  |  | Return no items from the picker and compare the selection. |
| C3 | test | rust | `src-tauri/src/transfer/sender.rs` | `staged_android_documents_keep_names_sizes_and_folder_layout` | Runs on Linux |
| C3 | gap | e2e |  |  | Send a folder from a real phone or an emulator. |
| C4 | test | tear | `tests/races/transfers.tear.ts` | `outgoing transfers keep their files and rows consistent` |  |
| C4 | test | unit | `src/routes/-stores/transfers-retry.test.ts` | `a failed send is repeated with the same files and replaces the failed entry` |  |
| C4 | test | unit | `src/routes/-helpers/host-selection.test.ts` | `removed selections are returned so native resources can be released` |  |
| C5 | gap | e2e |  |  | Pick photos with the same name on an iPhone. Checked by hand on an iPhone 13, because GitHub does not build the iOS app. |
| C6 | test | unit | `src/helpers/ios-requests.test.ts` | `after the module loads, a request fails before it leaves the page, and others still work` | Only the path of the requests on iOS, not the picker. |
| C6 | gap | e2e |  |  | Open the photo picker on a real iPhone, open another app, and come back. Checked by hand on an iPhone 13 for a canceled photo picker and a chosen file, because GitHub does not build the iOS app. |

## change-selection-before-sending

[Change the selection before sending](../flows/send/change-selection-before-sending.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-helpers/host-selection.test.ts` | `adding, removing and canceling one recipient never changes the other` |  |
| C2 | test | unit | `src/routes/-helpers/selection.test.ts` | `accumulates separate additions, keeps folders and distinguishes same names in different paths` |  |
| C3 | test | unit | `src/routes/-helpers/host-selection.test.ts` | `out-of-order picker results keep the initiating recipient` |  |
| C4 | test | unit | `src/routes/-helpers/host-selection.test.ts` | `canceled or disconnected host cannot regain stale picker results after returning` |  |
| C5 | test | tear | `src/routes/-helpers/host-selection.test.ts` | `in any order of picks, removals, sends and departures, a file is selected once or released once` |  |
| C6 | test | unit | `src/utils/tap-through.test.ts` | `the click of the tap that closed the menu does not reach what was behind it` | The guard |
| C6 | test | contract | `src/routes/-components/peers/peer-card-hostname-contract.test.ts` | `activates file actions by pointer or keyboard without forwarding the gesture to the host` | The menu uses it |
| C6 | gap | e2e |  |  | Tap the menu over Send on a phone. Checked by hand in the emulator, because GitHub has no Android device. |

## cancel-a-send

[Cancel a send](../flows/send/cancel-a-send.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` |  |
| C1 | test | rust | `src-tauri/src/transfer/cancellation.rs` | `cancellation_is_scoped_and_wakes_only_the_named_transfer` |  |
| C1 | test | rust | `src-tauri/src/transfer/cancellation.rs` | `cancelling_one_quic_transfer_keeps_the_other_connection_usable` |  |
| C2 | test | rust | `src-tauri/src/transfer/receiver.rs` | `sender_cancellation_while_waiting_for_approval_is_typed_and_acknowledged` |  |
| C2 | gap | rust |  |  | Cancel through TransferServer and check the event that closes the dialog. |
| C3 | test | rust | `src-tauri/src/transfer/receiver.rs` | `remote_cancellation_discards_only_the_incomplete_file` |  |
| C3 | test | rust | `src-tauri/tests/internet_transfer_e2e.rs` | `interruption_after_payload_start_removes_partial_files_on_both_routes` | Over the internet |
| C4 | test | rust | `src-tauri/src/transfer/receiver.rs` | `remote_cancellation_discards_only_the_incomplete_file` | Only the error text |
| C4 | gap | unit |  |  | Check the message for the error text of a remote cancellation. |
| C5 | test | rust | `src-tauri/tests/late_cancellation.rs` | `sender_cancels_after_the_last_byte_with_a_file_missing` | The internet and the local network |
| C5 | test | rust | `src-tauri/tests/late_cancellation.rs` | `sender_cancels_after_every_file_is_saved` | The internet and the local network |
| C5 | gap | tear-concurrency-rust |  |  | Race cancel with respond and with the final receipt in TransferRegistry and TransferServer. |
| C6 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `cancel-a-send: a transfer that ends under the finger does not turn the tap into another action` | With events that the page creates |
| C6 | test | unit | `src/routes/-components/peers/steady-tap.test.ts` | `a tap that was on its way when a transfer ends does nothing, and a later one works` | Only the decision |

## send-refused-or-expired

[See that a send was refused or expired](../flows/send/send-refused-or-expired.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` | Checks the state and the error |
| C1 | test | unit | `src/helpers/native-error.test.ts` | `native failures map to actionable translation keys` |  |
| C1 | test | rust | `src-tauri/tests/transfer_e2e.rs` | `transfer_rejected_by_receiver` |  |
| C2 | gap | rust |  |  | Pause the clock, let TransferServer reach the limit, and check both sides. |
| C3 | test | unit | `src/routes/-stores/transfers-retry.test.ts` | `a failed send is repeated with the same files and replaces the failed entry` |  |
| C3 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `send-refused-or-expired: Try again puts an open box on top in place of the failed one` | The box |
| C4 | test | contract | `src/routes/-components/peers/peer-card-hostname-contract.test.ts` | `uses the high-contrast error token for inline transfer failures` |  |
| C4 | gap | e2e |  |  | Measure the contrast of the failed state in both themes. |
| C5 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `send-refused-or-expired: a double tap on Dismiss does not act on the box that takes its place` | With events that the page creates |

## send-without-network

[Send without a network and try again](../flows/send/send-without-network.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | gap | rust |  |  | Connect to an address that never answers, with a paused clock, and check the error text. |
| C1 | test | unit | `src/helpers/native-error.test.ts` | `native failures map to actionable translation keys` | Only the messages |
| C2 | test | rust | `src-tauri/src/commands/mod.rs` | `multihomed_peer_uses_working_address_without_waiting_for_stale_route` |  |
| C3 | test | unit | `src/routes/-stores/transfers-retry.test.ts` | `repeated activation sends once and dismissing cannot release files being sent` |  |
| C3 | test | tear | `tests/races/transfers.tear.ts` | `outgoing transfers keep their files and rows consistent` |  |
| C4 | test | unit | `src/routes/-stores/transfers-retry.test.ts` | `a retry that cannot start keeps the failed entry available` |  |
| C4 | test | tear | `tests/races/transfers.tear.ts` | `outgoing transfers keep their files and rows consistent` |  |
| C5 | test | rust | `src-tauri/src/transfer/receiver.rs` | `ordinary_connection_loss_is_not_misreported_as_cancellation` | Receiving side |
| C5 | gap | rust |  |  | Drop the connection and check the error on the sending side. |
| C6 | gap | unit |  |  | Remove the peer and check that the card has no retry action. |
| C7 | test | e2e | `tests/e2e/send.e2e.ts` | `send-without-network: the card says when the other device goes silent and when it is back` | With a frozen receiver |
| C7 | test | rust | `src-tauri/src/internet/endpoint.rs` | `an_idle_connection_still_receives_packets` | Only the signal, on a direct internet connection |
| C7 | test | rust | `src-tauri/src/transfer/silence.rs` | `a_pause_of_this_device_is_not_a_silence_of_the_other_one` | Only the decision |
| C7 | gap | e2e |  |  | On real devices: turn off the Wi-Fi during a transfer, and leave the app on an iPhone during one. |

## send-to-several-devices

[Send to several devices at the same time](../flows/send/send-to-several-devices.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` |  |
| C1 | test | tear | `tests/races/transfers.tear.ts` | `outgoing transfers keep their files and rows consistent` |  |
| C2 | test | rust | `src-tauri/tests/concurrent_files.rs` | `concurrent_same_name_large_transfers_are_preserved` |  |
| C3 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `send-to-several-devices: each transfer is a box with its own files, numbers, and actions` | The texts |
| C3 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the header says what happens, and only the person opens it` | The colors of the bar |
| C4 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `send-to-several-devices: progress keeps the box, its focus, its scroll, and its state` |  |
| C5 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `send-to-several-devices: each transfer is a box with its own files, numbers, and actions` |  |
| C5 | test | unit | `src/routes/-components/peers/transfer-summary.test.ts` | `every transfer of a card has its own name` |  |
