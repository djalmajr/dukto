# Coverage: Receive

See [how to read this map](README.md).

## accept-a-transfer

[Accept a transfer](../flows/receive/accept-a-transfer.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/tests/transfer_e2e.rs` | `transfer_header_delivers_sender_identity_over_quic` |  |
| C1 | test | rust | `src-tauri/src/transfer/server.rs` | `accepted_transfer_notifies_the_request_and_the_result` | The event and the count |
| C1 | test | e2e | `tests/e2e/receive.e2e.ts` | `accept-a-transfer: the file is saved only after Accept` |  |
| C2 | test | e2e | `tests/e2e/receive.e2e.ts` | `accept-a-transfer: Escape and a click outside do not answer the request` |  |
| C3 | test | rust | `src-tauri/tests/transfer_e2e.rs` | `transfer_rejected_by_receiver` | Through the refusal |
| C3 | test | rust | `src-tauri/tests/internet_transfer_e2e.rs` | `rejection_and_cancellation_are_bounded_on_direct_and_relay_paths` | Through the refusal |
| C3 | test | e2e | `tests/e2e/receive.e2e.ts` | `accept-a-transfer: the file is saved only after Accept` |  |
| C4 | test | rust | `src-tauri/src/transfer/receiver.rs` | `large_file_roundtrip_confirms_every_byte_after_acceptance` |  |
| C4 | test | rust | `src-tauri/src/transfer/server.rs` | `accepted_transfer_notifies_the_request_and_the_result` |  |
| C5 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` |  |
| C5 | test | tear | `tests/races/requests.tear.ts` | `incoming requests are answered once and leave the screen when they end` |  |
| C6 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` | Only that the request stays |
| C6 | test | e2e | `tests/e2e/receive.e2e.ts` | `accept-a-transfer: an answer that cannot be delivered keeps the request and shows a message` | With a failure planted in the page |
| C7 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` |  |
| C8 | test | rust | `src-tauri/tests/receiver_path_safety.rs` | `receiver_rejects_symlinked_parent_without_writing_outside_destination` |  |
| C8 | test | rust | `src-tauri/src/transfer/safe_destination.rs` | `safe_destination_rejects_symlink_parent_without_touching_external_files` |  |
| C8 | test | tear | `src-tauri/src/transfer/safe_destination.rs` | `any_received_path_stays_inside_the_destination` |  |
| C9 | test | e2e | `tests/e2e/receive.e2e.ts` | `accept-a-transfer: a long name of the sender is shown whole` |  |
| C10 | test | e2e | `tests/e2e/double-tap.e2e.ts` | `accept-a-transfer: the second half of a double tap on Accept does not press what was behind the dialog` | With Settings behind, and events that the page creates |
| C10 | test | unit | `src/components/ui/press-guard.test.ts` | `a press after 300 ms works the first time` |  |
| C11 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `accept-a-transfer: the last one that ended stays open, and Dismiss all takes only what finished` |  |
| C11 | test | unit | `src/routes/-components/peers/card-state.test.ts` | `a transfer that completes leaves alone what the person changed and what has the focus` |  |
| C12 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `accept-a-transfer: the last one that ended stays open, and Dismiss all takes only what finished` |  |
| C13 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `accept-a-transfer: a list that comes one item at a time is counted once it is whole` | With events that the test creates |
| C13 | test | unit | `src/routes/-stores/transfers.test.ts` | `a receiver knows whether its list of items is whole` |  |

## reject-a-transfer

[Reject a transfer](../flows/receive/reject-a-transfer.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/tests/transfer_e2e.rs` | `transfer_rejected_by_receiver` |  |
| C1 | test | e2e | `tests/e2e/receive.e2e.ts` | `reject-a-transfer: Reject saves nothing and tells the sender` |  |
| C2 | test | rust | `src-tauri/src/transfer/server.rs` | `rejected_transfer_notifies_only_the_request` |  |
| C2 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` | The sending side |
| C3 | test | tear | `tests/races/requests.tear.ts` | `incoming requests are answered once and leave the screen when they end` | Also when the notification answers first |
| C4 | test | rust | `src-tauri/src/commands/internet.rs` | `only_per_transfer_outcomes_keep_the_authenticated_session_ready` | The classification |
| C4 | gap | rust |  |  | Refuse one transfer in a real session and complete the next one. |

## let-a-request-expire

[Let a request expire](../flows/receive/let-a-request-expire.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | e2e | `tests/e2e/receive.e2e.ts` | `let-a-request-expire: the request leaves after 60 seconds and the next one works` |  |
| C1 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` | Only that the event closes the dialog |
| C1 | test | rust | `src-tauri/src/transfer/server.rs` | `request_notification_goes_away_when_it_expires` | The real limit, and no answer counts after it |
| C2 | test | rust | `src-tauri/src/transfer/server.rs` | `answer_that_counts_just_before_it_expires_is_followed` | The answer comes first |
| C2 | test | rust | `src-tauri/src/transfer/server.rs` | `answer_just_after_it_expires_does_not_count` | The limit comes first |
| C3 | test | e2e | `tests/e2e/receive.e2e.ts` | `let-a-request-expire: the request leaves after 60 seconds and the next one works` | A new transfer |
| C3 | test | rust | `src-tauri/src/transfer/server.rs` | `request_notification_goes_away_when_it_expires` | An update is not blocked |
| C4 | test | e2e | `tests/e2e/double-tap.e2e.ts` | `let-a-request-expire: a tap on its way when the request leaves does not press what was behind it` | The finger goes down before or just after |

## answer-several-requests

[Answer several requests](../flows/receive/answer-several-requests.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` |  |
| C1 | test | e2e | `tests/e2e/receive.e2e.ts` | `answer-several-requests: each file follows the answer given to its own request` |  |
| C2 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` |  |
| C2 | test | e2e | `tests/e2e/receive.e2e.ts` | `answer-several-requests: each file follows the answer given to its own request` |  |
| C2 | test | tear | `tests/races/requests.tear.ts` | `incoming requests are answered once and leave the screen when they end` |  |
| C3 | test | unit | `src/routes/-stores/transfers.test.ts` | `keeps concurrent transfers independent and incoming approvals ordered and recoverable` |  |
| C3 | test | tear | `tests/races/requests.tear.ts` | `incoming requests are answered once and leave the screen when they end` |  |
| C4 | test | tear | `tests/races/requests.tear.ts` | `incoming requests are answered once and leave the screen when they end` | With answers on the screen and on the notification |
| C5 | test | e2e | `tests/e2e/receive.e2e.ts` | `answer-several-requests: a repeated Enter does not answer the next request` | A second press of Enter |
| C5 | gap | e2e |  |  | Hold Enter and Space down. The engine does not repeat a key. |
| C6 | test | unit | `src/routes/-components/transfers/answer-guard.test.ts` | `a press in the first 500 ms of a request is ignored` | Only the decision |
| C6 | test | unit | `src/routes/-components/transfers/answer-guard.test.ts` | `a press from before the request came in is ignored` | Only the decision |
| C6 | test | e2e | `tests/e2e/receive.e2e.ts` | `answer-several-requests: the second half of a double click does not answer the next request` | A click after an answer |
| C6 | test | unit | `src/routes/-components/transfers/answer-guard.test.ts` | `a click counts from when the pointer went down, however late the release is` | Only the decision |
| C6 | test | unit | `src/routes/-components/transfers/answer-guard.test.ts` | `a second finger does not hide a press that started too early` | Only the decision |
| C6 | test | e2e | `tests/e2e/receive.e2e.ts` | `answer-several-requests: a press that starts on one request does not answer the next, however late the release is` | With events of a mouse that the page creates |
| C6 | gap | e2e |  |  | Press the request that opens the dialog at once, and with a finger and a pen. |
| C7 | test | unit | `src/routes/-components/transfers/answer-guard.test.ts` | `a press after 500 ms answers` | Only the decision |
| C7 | test | e2e | `tests/e2e/receive.e2e.ts` | `answer-several-requests: each file follows the answer given to its own request` |  |
| C8 | gap | e2e |  |  | Hold an answer, let the next request take over, and make the answer fail. |

## keep-both-files-with-the-same-name

[Keep both files when names are equal](../flows/receive/keep-both-files-with-the-same-name.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/tests/transfer_e2e.rs` | `conflict_resolution_renames_duplicate` |  |
| C2 | test | rust | `src-tauri/tests/transfer_e2e.rs` | `conflict_resolution_renames_duplicate` |  |
| C2 | test | rust | `src-tauri/src/transfer/partial_file.rs` | `completed_partial_file_publishes_without_overwriting_existing_data` |  |
| C3 | test | rust | `src-tauri/src/transfer/partial_file.rs` | `concurrent_partial_file_commits_never_replace_each_other` |  |
| C3 | test | rust | `src-tauri/tests/concurrent_files.rs` | `concurrent_same_name_large_transfers_are_preserved` |  |
| C4 | test | rust | `src-tauri/tests/internet_transfer_e2e.rs` | `directories_empty_folders_and_conflicts_match_lan_behavior_on_both_routes` |  |
| C5 | test | rust | `src-tauri/src/transfer/fs.rs` | `sanitize_name_removes_invalid_chars` |  |
| C5 | test | rust | `src-tauri/src/transfer/fs.rs` | `sanitize_name_handles_reserved_windows` |  |
| C5 | test | tear | `src-tauri/src/transfer/safe_destination.rs` | `different_names_in_one_batch_never_become_the_same_file` |  |
| C6 | test | e2e | `tests/e2e/receive.e2e.ts` | `keep-both-files-with-the-same-name: the card shows the name that the file was saved with` |  |
| C6 | test | rust | `src-tauri/src/transfer/progress.rs` | `a_file_saved_under_another_name_is_announced_once_with_it` |  |
| C5 | test | tear | `src-tauri/src/transfer/fs.rs` | `different_names_never_resolve_to_the_same_file` |  |
| C5 | test | tear | `src-tauri/src/transfer/fs.rs` | `sanitized_names_are_already_clean` |  |
| C5 | test | tear | `src-tauri/src/transfer/fs.rs` | `reserved_windows_names_are_always_changed` |  |

## stop-or-lose-a-receive

[Stop or lose a transfer that is arriving](../flows/receive/stop-or-lose-a-receive.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/transfer/partial_file.rs` | `dropping_an_incomplete_partial_file_removes_only_its_own_temporary_data` | Only the cleanup of the file |
| C1 | test | rust | `src-tauri/tests/late_cancellation.rs` | `receiver_cancels_in_the_middle` | The internet and the local network |
| C1 | gap | rust |  |  | Cancel a LAN receive through TransferRegistry and list the folder. |
| C2 | test | rust | `src-tauri/src/transfer/receiver.rs` | `ordinary_connection_loss_is_not_misreported_as_cancellation` |  |
| C2 | test | unit | `src/helpers/native-error.test.ts` | `native failures map to actionable translation keys` |  |
| C3 | gap | rust |  |  | Interrupt a batch in its second file and check the first. |
| C4 | test | unit | `src/helpers/native-error.test.ts` | `native failures map to actionable translation keys` | Only the message |
| C4 | gap | rust |  |  | Write to a destination that returns StorageFull. |
| C5 | test | e2e | `tests/e2e/receive.e2e.ts` | `stop-or-lose-a-receive: the speed leaves when the bytes stop coming` | With events that the test creates |
| C6 | test | e2e | `tests/e2e/receive.e2e.ts` | `stop-or-lose-a-receive: the card says when the other device goes silent and when it is back` | With a frozen sender |
| C6 | test | rust | `src-tauri/src/transfer/silence.rs` | `a_connection_without_data_is_not_silent_but_a_stopped_device_is` | The connection of the local network |
| C6 | gap | e2e |  |  | Receive over the internet from a device that freezes. |
| C7 | test | rust | `src-tauri/tests/abandoned_partial_files.rs` | `an_accepted_transfer_removes_old_partial_files_from_each_folder_it_writes_to` |  |
| C7 | test | rust | `src-tauri/tests/abandoned_partial_files.rs` | `a_recent_partial_file_stays` |  |
| C7 | test | rust | `src-tauri/tests/abandoned_partial_files.rs` | `an_old_file_with_a_similar_name_stays` |  |
| C8 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `accept-a-transfer: the last one that ended stays open, and Dismiss all takes only what finished` | The box opens |
| C8 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `send-to-several-devices: each transfer is a box with its own files, numbers, and actions` | The files |
| C8 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `stop-or-lose-a-receive: a failed box opens although the system kept the release of the mouse` | With events that the page creates |
| C8 | gap | e2e |  |  | Move the real window during a transfer that fails. |

## allow-storage-on-android

[Allow storage access on an older Android](../flows/receive/allow-storage-on-android.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | gap | e2e |  |  | Refuse the permission on an Android 10 emulator. |
| C2 | test | unit | `src/helpers/native-error.test.ts` | `native failures map to actionable translation keys` | Only the message |
| C2 | gap | e2e |  |  | Read the message inside the dialog. |
| C3 | gap | e2e |  |  | Reject on a phone without the permission. |

## open-the-received-files

[Open the folder with the received files](../flows/receive/open-the-received-files.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/helpers/open-destination-directory.test.ts` | `asks the backend to open the configured destination` | Only the call |
| C1 | gap | e2e |  |  | Check the command and its effect in the real app. Checked by hand on Linux (Hyprland). |
| C2 | test | rust | `src-tauri/src/commands/mod.rs` | `only_a_saved_folder_that_still_exists_is_opened` | Only the refusal |
| C2 | test | e2e | `tests/e2e/phone.e2e.ts` | `open-the-received-files: on a phone, a double tap opens the folder once and a failure shows a message` | In the page of a phone, with a simulated native side |
| C4 | test | e2e | `tests/e2e/phone.e2e.ts` | `open-the-received-files: the header of a phone has the button and fits in 320 pixels` | In the page of a phone, with a simulated native side |
| C5 | test | contract | `scripts/configure-android.test.mjs` | `opens the destination folder and the notification settings of the system` |  |
| C5 | gap | e2e |  |  | Checked by hand on an Android 13 phone with the Download folder, and on an Android 13 emulator also with another folder and a folder on a virtual memory card. Repeat it with a physical card. |
| C6 | test | e2e | `tests/e2e/phone.e2e.ts` | `open-the-received-files: on a phone, a double tap opens the folder once and a failure shows a message` | In the page of a phone, with a simulated native side |
| C6 | test | unit | `src/helpers/open-once.test.ts` | `a double tap opens one screen, before and after the system answers` |  |
| C6 | test | unit | `src/helpers/open-once.test.ts` | `a tap that arrives while the page is leaving opens nothing, however slow the phone` |  |
| C7 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `open-the-received-files: Open folder is in the box, which says when it fails` | With an answer that the test plants, so no file manager opens |
| C7 | test | unit | `src/helpers/open-destination-directory.test.ts` | `a phone opens the folder once on a double tap, and a computer opens it on every click` | Only the calls |
| C7 | test | e2e | `tests/e2e/phone.e2e.ts` | `open-the-received-files: on a phone, a double tap on Open folder of a box opens it once, and the box says when it fails` | In the page of a phone, with a simulated native side |
| C7 | gap | e2e |  |  | Checked by hand on Linux (Hyprland), and on an Android 13 phone and an iPhone 13, also with a double tap. Repeat it on an iPhone after a restart. |
| C8 | test | e2e | `tests/e2e/internet.e2e.ts` | `open-the-received-files: a message appears just below the title bar, with or without a dialog` |  |
| C8 | test | e2e | `tests/e2e/phone.e2e.ts` | `open-the-received-files: on a phone, a message appears just below the header, with or without a sheet` | In the page of a phone, with a simulated native side |
