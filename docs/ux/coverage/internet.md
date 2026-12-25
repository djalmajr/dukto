# Coverage: Internet

See [how to read this map](README.md).

## invite-by-link-or-qr

[Invite a device by link or QR code](../flows/internet/invite-by-link-or-qr.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/internet/share.rs` | `qr_encodes_a_fragment_deep_link_without_plaintext_secret_in_the_svg` |  |
| C1 | test | contract | `src/routes/-components/peers/remote-peer-entry.test.ts` | `shows icons and inline loading feedback on invitation actions` |  |
| C1 | gap | e2e |  |  | Create an invitation with a stand-in for the native side. |
| C2 | test | contract | `src/routes/-components/peers/remote-peer-entry.test.ts` | `renders the owner invitation link and copies that explicit field value` |  |
| C2 | gap | e2e |  |  | Read the clipboard and the message. |
| C3 | gap | e2e |  |  | Cover share, clipboard, and a canceled share. |
| C4 | test | rust | `src-tauri/src/commands/internet.rs` | `production_session_command_path_reaches_ready_only_after_bound_authentication` | The native side |
| C4 | test | contract | `src/routes/-components/peers/remote-peer-entry.test.ts` | `keeps ready peers visible and removes them only after a terminal connection update` |  |
| C4 | gap | e2e |  |  | Emit the ready state and check the dialog and the card. |
| C5 | gap | e2e |  |  | Make create_internet_invite fail, read the message, and create again. |

## cancel-or-expire-an-invitation

[Cancel an invitation or let it expire](../flows/internet/cancel-or-expire-an-invitation.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/commands/internet.rs` | `create_import_and_cancel_return_only_redacted_views` |  |
| C1 | test | rust | `src-tauri/tests/internet_command_boundary.rs` | `internet_commands_are_reachable_through_the_tauri_ipc_boundary` |  |
| C2 | test | rust | `src-tauri/src/internet/share.rs` | `deep_link_round_trip_is_strict_and_expiring` |  |
| C2 | test | rust | `src-tauri/src/state/internet_session.rs` | `invitation_share_link_is_owner_only_expiring_and_pairing_scoped` |  |
| C3 | test | unit | `src/routes/-components/peers/remote-session-status.test.ts` | `surfaces pairing, cancellation, expiry, and recoverable failure` |  |
| C3 | test | rust | `src-tauri/src/state/internet_session.rs` | `cancellation_expiration_and_invalid_transitions_are_deterministic` |  |
| C3 | gap | e2e |  |  | Move the clock and check the text and the next step. |
| C4 | test | rust | `src-tauri/src/state/internet_session.rs` | `authenticated_sessions_remain_ready_after_the_invitation_and_transfer_finish` |  |
| C4 | test | unit | `src/routes/-components/peers/remote-session-status.test.ts` | `keeps an authenticated session active after its invitation expires` |  |
| C5 | gap | tear-concurrency-rust |  |  | Race mark_ready with cancel and expire in RemoteSessionRegistry. |

## join-by-link

[Join with a pasted link](../flows/internet/join-by-link.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/commands/internet.rs` | `production_session_command_path_reaches_ready_only_after_bound_authentication` | The native side |
| C1 | gap | e2e |  |  | Paste a link with a stand-in for the native side. |
| C2 | test | contract | `src/routes/-components/peers/remote-peer-entry.test.ts` | `shows an immediate peer-card connection state instead of the empty list` |  |
| C2 | gap | e2e |  |  | Hold the reply and read the card. |
| C3 | test | rust | `src-tauri/src/commands/internet.rs` | `qr_deep_link_import_is_single_use_and_share_view_has_no_plaintext_bearer` |  |
| C3 | test | rust | `src-tauri/src/internet/share.rs` | `deep_link_round_trip_is_strict_and_expiring` |  |
| C3 | test | rust | `src-tauri/src/internet/rendezvous.rs` | `server_observes_only_opaque_slot_and_ciphertext_then_consumes_once` |  |
| C3 | gap | e2e |  |  | Read the message. Today it is the general one, which does not say that the link expired. |
| C4 | test | unit | `src/routes/-components/peers/remote-session-status.test.ts` | `distinguishes direct and relay routes` | The title text |
| C4 | test | rust | `src-tauri/src/internet/endpoint.rs` | `custom_relay_fallback_reports_the_selected_relay_route` |  |
| C4 | gap | e2e |  |  | Read the badge for both routes. |
| C5 | gap | e2e |  |  | Today the message stays until the next action. |

## join-by-qr-or-opened-link

[Join by scanning a QR code or opening a link](../flows/internet/join-by-qr-or-opened-link.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | contract | `src/routes/-components/peers/remote-peer-entry.test.ts` | `consumes registered deep links without logging or storing their bearer value` |  |
| C1 | gap | e2e |  |  | Open a link in the three states on every platform. |
| C2 | test | rust | `src-tauri/src/commands/internet.rs` | `qr_deep_link_import_is_single_use_and_share_view_has_no_plaintext_bearer` | Only the copied link |
| C2 | gap | rust |  |  | Decode the QR code and compare it with the link. |
| C3 | gap | e2e |  |  | Today the message is the general one, which does not ask to disconnect first. |
| C4 | gap | tear-model-front |  |  | Deliver getCurrent and onOpenUrl with the same link in different orders. |

## confirm-a-pairing-code

[Confirm the 8-digit code](../flows/internet/confirm-a-pairing-code.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/commands/internet.rs` | `imported_session_accepts_only_a_valid_manual_pake_code` |  |
| C1 | gap | e2e |  |  | Type letters and fewer digits. |
| C2 | test | rust | `src-tauri/src/commands/internet.rs` | `production_session_command_path_rejects_a_wrong_manual_code` |  |
| C3 | gap | e2e |  |  | A link connects at once, and the app never shows the format that asks for the code. |

## transfer-and-disconnect

[Transfer over the internet and disconnect](../flows/internet/transfer-and-disconnect.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/tests/internet_transfer_e2e.rs` | `single_file_and_batch_keep_checksums_and_progress_on_direct_and_relay_paths` |  |
| C1 | test | rust | `src-tauri/src/commands/internet.rs` | `production_session_path_transfers_verified_bytes_on_direct_and_relay` |  |
| C2 | test | rust | `src-tauri/src/state/internet_session.rs` | `completed_transfer_returns_authenticated_session_to_ready_until_disconnect` | The native side |
| C2 | test | rust | `src-tauri/src/commands/internet.rs` | `only_per_transfer_outcomes_keep_the_authenticated_session_ready` | The native side |
| C2 | test | rust | `src-tauri/tests/late_cancellation.rs` | `receiver_cancels_after_the_last_byte_with_a_file_missing` | Another transfer uses the same connection |
| C2 | gap | e2e |  |  | Emit the states of the three outcomes and check that the card stays. |
| C3 | test | rust | `src-tauri/src/commands/internet.rs` | `create_import_and_cancel_return_only_redacted_views` |  |
| C3 | test | contract | `src/routes/-components/peers/remote-peer-entry.test.ts` | `offers sending to both authenticated session peers after the remote session is ready` |  |
| C4 | test | rust | `src-tauri/src/state/internet_session.rs` | `completed_transfer_returns_authenticated_session_to_ready_until_disconnect` | Only this device |
| C4 | gap | rust |  |  | Disconnect one side and check the event on the other. |
| C5 | test | contract | `src/routes/-components/peers/remote-peer-entry.test.ts` | `merges an internet session with the authenticated application peer` |  |
| C5 | gap | unit |  |  | List the same device from both sources. |
| C6 | gap | tear-concurrency-rust |  |  | Overlap an outgoing and an incoming transfer in one session. |
| C7 | gap | e2e |  |  | Open the dialog in the ready state and read it. |

## lose-the-internet-connection

[Lose the internet connection](../flows/internet/lose-the-internet-connection.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/commands/internet.rs` | `only_per_transfer_outcomes_keep_the_authenticated_session_ready` | The classification |
| C1 | test | contract | `src/routes/-components/peers/remote-peer-entry.test.ts` | `keeps ready peers visible and removes them only after a terminal connection update` |  |
| C1 | gap | e2e |  |  | Emit the failed state and read the message. |
| C2 | gap | e2e |  |  | Emit the failed state during a transfer and find its row. |
| C3 | gap | e2e |  |  | Create an invitation after the failed state. |
