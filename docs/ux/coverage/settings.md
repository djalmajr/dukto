# Coverage: Settings

See [how to read this map](README.md).

## change-the-device-name

[Change the device name](../flows/settings/change-the-device-name.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | rust | `src-tauri/src/state/app_state.rs` | `updating_display_name_changes_the_runtime_identity_and_persists_it` |  |
| C1 | test | rust | `src-tauri/src/state/app_state.rs` | `saved_display_name_overrides_the_system_identity` |  |
| C2 | test | rust | `src-tauri/src/discovery/mdns_ios.rs` | `device_stays_while_another_service_announces_it` | Only that the device stays listed |
| C2 | gap | rust |  |  | Change the name with update_identity and read it from a second discovery. |
| C3 | test | e2e | `tests/e2e/settings.e2e.ts` | `change-the-device-name: an empty name is refused with a message` |  |
| C4 | test | e2e | `tests/e2e/settings.e2e.ts` | `change-the-device-name: text that is being typed is not lost when another setting changes` |  |
| C5 | test | e2e | `tests/e2e/settings.e2e.ts` | `change-the-device-name: the message follows the language and leaves when a name is typed` |  |

## change-the-destination-folder

[Change where files are saved](../flows/settings/change-the-destination-folder.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/helpers/destination-directory.test.ts` | `destination selection uses the native Android tree picker and keeps the desktop dialog` |  |
| C2 | test | rust | `src-tauri/src/state/app_state.rs` | `settings_persist_via_update` | In memory |
| C2 | test | rust | `src-tauri/src/state/settings.rs` | `save_and_load_roundtrip` |  |
| C3 | gap | unit |  |  | Return null from the picker and check that nothing is saved. |
| C4 | gap | e2e |  |  | Return an error from the picker and read the message. |
| C5 | gap | rust |  |  | Change the setting between two transfers through TransferServer. |
| C6 | test | e2e | `tests/e2e/settings.e2e.ts` | `change-the-destination-folder: a long path shows the name of the folder` |  |
| C7 | test | unit | `src/helpers/destination-directory.test.ts` | `only iPhone and iPad have a fixed destination folder` | The rule |
| C7 | test | contract | `src/routes/-components/settings/settings-modal.test.ts` | `shows the folder of the Files app and no Change where the destination is fixed` |  |
| C7 | gap | e2e |  |  | Open Settings on an iPhone. Checked by hand in the iPhone simulator, because GitHub does not build the iOS app. |

## change-the-look-and-language

[Change the appearance and the language](../flows/settings/change-the-look-and-language.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | gap | e2e |  |  | Change the theme, reload, and read the page theme. |
| C2 | test | unit | `src/stores/settings.test.ts` | `on Android, the page and the bars follow the system only with the system theme` | Only Android |
| C2 | gap | e2e |  |  | Change the system theme with the app open. On the other systems, the code has no listener for that change. |
| C3 | test | unit | `src/helpers/locales.test.ts` | `all UI locales have matching keys and interpolation parameters` |  |
| C4 | test | unit | `src/helpers/i18n-native-language.test.ts` | `the native side receives the language at startup and on every change` |  |
| C4 | test | rust | `src-tauri/src/state/app_state.rs` | `supported_languages_are_persisted` |  |
| C4 | test | rust | `src-tauri/src/platform/desktop_lifecycle.rs` | `language_change_updates_the_menu_texts` |  |
| C5 | gap | e2e |  |  | Open every dialog at 480 by 360 in the three languages. The fixture tests/ui/localization.html covers only part of it by hand. |
| C6 | test | unit | `src/helpers/page-language.test.ts` | `the page tells that its Portuguese is from Brazil` | Only the rule |
| C6 | test | e2e | `tests/e2e/settings.e2e.ts` | `change-the-look-and-language: the texts and the declared language of the page follow the choice` |  |
| C7 | test | unit | `src/stores/settings.test.ts` | `on Android, the bars get the theme that the page shows, not the one of the system` | The page side |
| C7 | test | contract | `scripts/configure-android.test.mjs` | `the bars take the theme of the page, also after Android recreates the activity` | The native side |
| C7 | gap | e2e |  |  | Measure the colors of the bars in every combination of themes. Checked by hand in the Android emulator. |

## turn-notifications-on-and-off

[Turn notifications on and off](../flows/settings/turn-notifications-on-and-off.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-components/settings/setting-toggle.test.ts` | `a failed change enables the switch again and explains the failure` |  |
| C1 | test | unit | `src/helpers/notification-permission.test.ts` | `a choice that was not saved does not ask for permission` |  |
| C2 | test | unit | `src/routes/-components/settings/setting-toggle.test.ts` | `two quick clicks send one call, and the next click works after the answer` |  |
| C3 | test | rust | `src-tauri/src/transfer/server.rs` | `disabled_notifications_do_not_change_the_events` |  |
| C4 | test | unit | `src/helpers/notification-permission.test.ts` | `the switches have no value until the first read ends` |  |
| C4 | gap | e2e |  |  | Hold the reply and check that the switch is disabled. |
| C5 | test | e2e | `tests/e2e/settings.e2e.ts` | `turn-notifications-on-and-off: the choice is saved and shown again after a reload` |  |

## turn-background-receiving-on-and-off

[Turn receiving with the window closed on and off](../flows/settings/turn-background-receiving-on-and-off.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | e2e | `tests/e2e/settings.e2e.ts` | `turn-background-receiving-on-and-off: the choice is saved and shown again after a reload` |  |
| C2 | test | e2e | `tests/e2e/settings.e2e.ts` | `turn-background-receiving-on-and-off: the choice is saved and shown again after a reload` |  |

## read-the-privacy-policy

[Read the privacy policy](../flows/settings/read-the-privacy-policy.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/helpers/privacy-policy.test.ts` | `privacy policy uses the native Android intent and the desktop shell opener` |  |
| C2 | gap | e2e |  |  | Make the opener fail and read the message. |
| C3 | gap | e2e |  |  | Use the three ways and check that the list is shown. |
| C4 | test | unit | `src/helpers/dialog-step.test.ts` | `Back never opens a dialog that was closed` | The rule, also for the internet dialog |
| C4 | gap | e2e |  |  | Checked by hand on an Android 16 emulator, because the end-to-end runner has no Back. |
| C5 | test | e2e | `tests/e2e/double-tap.e2e.ts` | `read-the-privacy-policy: the second half of a double tap on Close does not press what was behind Settings` | In the layout of a phone |
| C5 | test | e2e | `tests/e2e/double-tap.e2e.ts` | `read-the-privacy-policy: a tap just after the handle closes Settings does not press what was behind it` |  |
| C5 | test | unit | `src/components/ui/press-guard.test.ts` | `an early press reaches nothing, however late the release is` |  |
