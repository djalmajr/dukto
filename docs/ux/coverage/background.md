# Coverage: Background and notifications

See [how to read this map](README.md).

## close-the-window-and-keep-receiving

[Close the window and keep receiving](../flows/background/close-the-window-and-keep-receiving.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `closing_the_main_window_keeps_the_app_running_in_background` |  |
| C1 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `close_hides_only_when_running_in_background` |  |
| C2 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `tray_is_created_once_and_follows_the_option` | With a stand-in for the tray |
| C2 | gap | e2e |  |  | Check the real icon on the three desktop systems. |
| C3 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `app_nap_activity_is_held_once_and_released` | Only that macOS does not slow the app |
| C3 | test | e2e | `tests/e2e/background.e2e.ts` | `close-the-window-and-keep-receiving: a request that arrives with the window closed waits for its return` | Receiving, not staying visible to other devices |
| C3 | gap | e2e |  |  | Hide the window and look for the device from another one. |
| C4 | test | e2e | `tests/e2e/background.e2e.ts` | `close-the-window-and-keep-receiving: a request that arrives with the window closed waits for its return` | Opens the window with the function of the tray menu, not with the menu |
| C5 | gap | e2e |  |  | Read the active app after closing the window. |
| C6 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `closing_the_main_window_keeps_the_app_running_in_background` | What Dukto asks macOS, not the Dock itself |
| C6 | gap | e2e |  |  | Look at the Dock after closing and opening the window. The screen tests never enter the Dock. |

## use-the-tray-menu

[Open and quit from the tray](../flows/background/use-the-tray-menu.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `language_change_updates_the_menu_texts` |  |
| C1 | test | rust | `src-tauri/src/native_text.rs` | `each_language_has_its_own_texts` |  |
| C2 | gap | e2e |  |  | Hide and minimize the window, then use the menu. |
| C3 | test | rust | `src-tauri/src/discovery/mdns.rs` | `explicit_shutdown_announces_peer_removal` | The announcement; skipped on CI |
| C3 | gap | e2e |  |  | Quit from the menu and check the process. |
| C4 | gap | e2e |  |  | Start the app twice on Windows and Linux. Done by hand on both. |

## close-the-window-and-quit

[Close the window and quit](../flows/background/close-the-window-and-quit.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `closing_the_main_window_quits_when_the_option_is_off` |  |
| C2 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `turning_on_without_a_tray_goes_back_to_off_every_time` |  |
| C2 | test | unit | `src/stores/notification-permission.test.ts` | `the background choice changes only after the native side accepts it` |  |
| C2 | test | unit | `src/routes/-components/settings/setting-toggle.test.ts` | `a failed change enables the switch again and explains the failure` |  |
| C3 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `close_quits_when_the_tray_cannot_be_created` |  |
| C3 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `close_quits_when_the_tray_cannot_be_shown_again` |  |
| C4 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `a_slow_desktop_does_not_change_the_last_answer` | A desktop that answers too late |
| C4 | gap | tear-model-rust |  |  | Drive DesktopLifecycle with a tray that fails at chosen moments. |
| C5 | gap | e2e |  |  | Today the app ends at once and the transfer fails. Confirm the wanted behavior first. |

## answer-from-a-notification

[Answer a request from a notification](../flows/background/answer-from-a-notification.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/transfer/server.rs` | `accepted_transfer_notifies_the_request_and_the_result` |  |
| C1 | test | rust | `src-tauri/src/transfer/server.rs` | `rejected_transfer_notifies_only_the_request` |  |
| C2 | test | rust | `src-tauri/src/notifications.rs` | `notifies_only_when_enabled_and_not_focused` | Only the decision |
| C2 | test | rust | `src-tauri/src/transfer/server.rs` | `disabled_notifications_do_not_change_the_events` |  |
| C2 | gap | rust |  |  | Send focus events through handle_run_event and check that a focused app gives no notification. |
| C3 | test | rust | `src-tauri/src/notifications.rs` | `title_follows_the_kind_and_the_language` |  |
| C3 | test | rust | `src-tauri/src/notifications.rs` | `body_uses_the_singular_only_for_one_item` |  |
| C3 | test | rust | `src-tauri/src/native_text.rs` | `notification_texts_match_the_interface` |  |
| C4 | test | rust | `src-tauri/src/notifications.rs` | `direction_marks_are_removed_from_names` |  |
| C4 | test | rust | `src-tauri/src/notifications.rs` | `control_characters_in_names_become_spaces` |  |
| C4 | test | rust | `src-tauri/src/notifications.rs` | `markup_is_escaped_once` |  |
| C4 | test | rust | `src-tauri/src/notifications.rs` | `long_names_are_cut_to_64_characters_each` |  |
| C5 | test | rust | `src-tauri/src/transfer/server.rs` | `click_shows_the_window_and_does_not_answer` | With a test notification server, on Linux |
| C5 | gap | e2e |  |  | Select a real notification with the window hidden. Done by hand on macOS, Linux, and Windows 11. |
| C6 | test | rust | `src-tauri/src/transfer/server.rs` | `slow_notifications_do_not_delay_the_transfer` |  |
| C6 | test | rust | `src-tauri/src/transfer/server.rs` | `failing_notifications_do_not_affect_the_transfer` |  |

## allow-notifications-on-a-phone

[Allow notifications on a phone](../flows/background/allow-notifications-on-a-phone.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/stores/notification-permission.test.ts` | `a phone asks after the first sent or received transfer, and not when it opens` |  |
| C1 | test | unit | `src/stores/notification-permission.test.ts` | `a transfer that did not complete does not ask` |  |
| C2 | test | unit | `src/helpers/notification-permission.test.ts` | `in any order of transfers, reads and answers, transfers ask at most once and the last answer wins` |  |
| C2 | test | unit | `src/helpers/notification-permission.test.ts` | `asks once each time the app opens` |  |
| C3 | test | unit | `src/stores/notification-permission.test.ts` | `a transfer that ends while the page is hidden asks once when it is visible again` |  |
| C4 | test | unit | `src/helpers/notification-permission.test.ts` | `on a phone it is on only with the saved choice and the permission` |  |
| C4 | test | unit | `src/helpers/notification-permission.test.ts` | `turning it on without permission reports it as blocked and stays off` |  |
| C5 | test | unit | `src/stores/notification-permission.test.ts` | `a phone reads the permission when the app returns to the foreground` |  |
| C5 | test | e2e | `tests/e2e/phone.e2e.ts` | `allow-notifications-on-a-phone: the button opens the system settings, and the switch follows the answer` | In the page of a phone, with a simulated native side |
| C5 | gap | e2e |  |  | Checked by hand with and without the permission on an Android 13 emulator and an iPhone 13, and with it on an Android 13 phone. |
| C6 | test | e2e | `tests/e2e/phone.e2e.ts` | `allow-notifications-on-a-phone: the button opens the system settings, and the switch follows the answer` | In the page of a phone, with a simulated native side |
| C6 | test | contract | `scripts/configure-android.test.mjs` | `opens the destination folder and the notification settings of the system` | Android |
| C6 | gap | e2e |  |  | Checked by hand on an Android 13 phone, also with a double tap, and on an iPhone 13. Both opened the notification page of Dukto. |
| C7 | test | unit | `src/routes/-components/settings/setting-toggle.test.ts` | `a screen that does not open shows the failure, and the button stays for another try` |  |
| C7 | test | e2e | `tests/e2e/phone.e2e.ts` | `allow-notifications-on-a-phone: the button opens the system settings, and the switch follows the answer` | In the page of a phone, with a simulated native side |

## receive-in-background-on-android

[Receive in the background on Android](../flows/background/receive-in-background-on-android.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/stores/notification-permission.test.ts` | `Android saves the background choice only with the permission` |  |
| C1 | test | unit | `src/helpers/notification-permission.test.ts` | `on Android it stays off and unsaved when the user does not allow notifications` |  |
| C2 | test | unit | `src/helpers/notification-permission.test.ts` | `turning it off on Android does not read or ask for the permission` |  |
| C3 | gap | e2e |  |  | Checked by hand on an emulator. The end-to-end runner does not support phones. |
| C4 | gap | e2e |  |  | Checked by hand on an emulator with the screen off. On an Android 13 phone, a transfer that was already accepted ended with the phone locked, and a request created its notification with another app on the screen. That phone was charging: repeat it on battery, and answer on the notification. |
| C5 | test | rust | `src-tauri/src/transfer/server.rs` | `notification_answers_reach_only_their_own_request` |  |
| C5 | test | rust | `src-tauri/src/transfer/server.rs` | `only_the_first_answer_counts` |  |
| C6 | test | tear | `tests/races/requests.tear.ts` | `incoming requests are answered once and leave the screen when they end` | With a simulated native side |
| C7 | test | contract | `scripts/configure-android.test.mjs` | `going back from the first screen never ends Dukto` | The generated activity |
| C7 | gap | e2e |  |  | Checked by hand on an Android 16 emulator, with a request after Back. |
| C8 | test | unit | `src/routes/-components/settings/setting-toggle.test.ts` | `the permission turns on the switch only after the person left to allow it` |  |
| C8 | test | e2e | `tests/e2e/phone.e2e.ts` | `receive-in-background-on-android: the option that was blocked goes on when the person returns with the permission` | In the page of a phone, with a simulated native side |
| C8 | test | unit | `src/routes/-components/settings/setting-toggle.test.ts` | `either button serves every switch that the person tried, and no other` |  |
| C8 | test | e2e | `tests/e2e/phone.e2e.ts` | `receive-in-background-on-android: with both options blocked, either button turns on both` | In the page of a phone, with a simulated native side |
| C8 | test | e2e | `tests/e2e/phone.e2e.ts` | `receive-in-background-on-android: closing Settings, or not using the button, leaves the option off` | In the page of a phone, with a simulated native side |
| C8 | gap | e2e |  |  | Checked by hand on an Android 13 emulator: refused twice, back without and with the permission, with Settings closed, and with both options blocked, using either button. |

## keep-dukto-open-on-iphone

[Keep Dukto open on iPhone](../flows/background/keep-dukto-open-on-iphone.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | gap | e2e |  |  | Open Settings with the iOS platform. |
| C2 | gap | e2e |  |  | Wait longer than the lock time on a real iPhone. |
| C3 | test | rust | `src-tauri/src/discovery/mdns_ios.rs` | `discovery_recovers_after_the_system_closes_its_connections` | Runs on macOS |
