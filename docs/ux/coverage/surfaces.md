# Surfaces

Every screen, dialog, and message that a person can reach. A new one needs a line here and a flow.

| Surface | Source | Flows |
| --- | --- | --- |
| Empty device list | `src/components/empty-state.tsx` | `find-nearby-device` |
| Empty device list when iOS refuses the local network | `src/routes/-components/peers/peer-list.tsx` | `find-nearby-device` |
| Device list and order | `src/routes/-components/peers/host-order.tsx` | `reorder-devices`, `reorder-with-the-keyboard` |
| Message when the order cannot be saved | `src/routes/-components/peers/peer-list.tsx` | `reorder-devices` |
| Device card, its collapsed state, and actions menu | `src/routes/-components/peers/peer-card.tsx` | `send-files-from-menu`, `send-with-the-keyboard`, `transfer-and-disconnect`, `collapse-a-device` |
| Drop highlight | `src/routes/-components/transfers/drop-zone.tsx` | `send-by-drag-and-drop` |
| Preview of the selection | `src/routes/-components/transfers/send-preview.tsx` | `change-selection-before-sending`, `send-from-phone-library` |
| Transfer boxes: waiting, active, completed, failed | `src/routes/-components/peers/peer-card.tsx` | `send-files-from-menu`, `send-to-several-devices`, `send-refused-or-expired`, `send-without-network`, `cancel-a-send`, `stop-or-lose-a-receive`, `accept-a-transfer`, `open-the-received-files` |
| Error message above the list | `src/components/error-display.tsx` | `send-files-from-menu`, `postpone-an-update` |
| Incoming transfer dialog | `src/routes/-components/transfers/incoming-request.tsx` | `accept-a-transfer`, `reject-a-transfer`, `let-a-request-expire`, `answer-several-requests`, `allow-storage-on-android`, `answer-with-the-keyboard` |
| Title bar and phone header | `src/routes/__root.tsx` | `open-the-received-files`, `change-the-device-name`, `invite-by-link-or-qr` |
| Window buttons on Windows | `src/components/window-controls.tsx` | `close-the-window-and-keep-receiving`, `close-the-window-and-quit` |
| Message when the folder cannot be opened, from the title bar | `src/routes/__root.tsx` | `open-the-received-files` |
| Internet dialog: create or paste | `src/routes/-components/peers/remote-peer-entry.tsx` | `invite-by-link-or-qr`, `join-by-link` |
| Internet dialog: invitation with QR code | `src/routes/-components/peers/remote-peer-entry.tsx` | `invite-by-link-or-qr`, `cancel-or-expire-an-invitation` |
| Internet dialog: pairing code | `src/routes/-components/peers/remote-peer-entry.tsx` | `confirm-a-pairing-code` |
| Internet dialog: already connected | `src/routes/-components/peers/remote-peer-entry.tsx` | `transfer-and-disconnect` |
| State of the invitation | `src/routes/-components/peers/remote-session-status.tsx` | `cancel-or-expire-an-invitation` |
| Internet card, with Direct or Via server | `src/routes/-components/peers/remote-peer-entry.tsx` | `join-by-link`, `transfer-and-disconnect`, `lose-the-internet-connection` |
| Internet messages: copied, shared, failed, spent, disconnected | `src/routes/-components/peers/remote-peer-entry.tsx` | `invite-by-link-or-qr`, `join-by-link`, `transfer-and-disconnect`, `lose-the-internet-connection` |
| Settings | `src/routes/-components/settings/settings-modal.tsx` | `change-the-device-name`, `change-the-destination-folder`, `change-the-look-and-language`, `turn-notifications-on-and-off`, `turn-background-receiving-on-and-off`, `read-the-privacy-policy`, `share-usage-information`, `keep-dukto-open-on-iphone`, `use-settings-with-the-keyboard` |
| Usage-information question | `src/routes/-components/usage-question-dialog.tsx` | `share-usage-information` |
| Messages of the switches | `src/routes/-components/settings/setting-switch.tsx` | `close-the-window-and-quit`, `allow-notifications-on-a-phone`, `receive-in-background-on-android` |
| Message with the latest version | `src/routes/-components/settings/settings-modal.tsx` | `check-for-updates` |
| Update dialog | `src/routes/-components/settings/update-available-dialog.tsx` | `install-an-update`, `postpone-an-update` |
| Tray icon and menu | `src-tauri/src/platform/desktop_lifecycle.rs` | `use-the-tray-menu`, `close-the-window-and-keep-receiving` |
| System notifications | `src-tauri/src/notifications.rs` | `answer-from-a-notification` |
| Notification permission of the system | `src/helpers/notification-permission.ts` | `allow-notifications-on-a-phone`, `receive-in-background-on-android` |
| Files app opened from Dukto on a phone | `src-tauri/src/commands/mod.rs` | `open-the-received-files` |
| Notification settings of the system, opened from Settings | `src-tauri/src/commands/mod.rs` | `allow-notifications-on-a-phone`, `receive-in-background-on-android` |
| Settings of Dukto in iOS, opened from the empty list | `src-tauri/src/commands/mod.rs` | `find-nearby-device` |
| Storage permission and pickers on Android | `src-tauri/android/DestinationPlugin.kt` | `allow-storage-on-android`, `change-the-destination-folder`, `send-from-phone-library` |
| Old WebView dialog on Android | `src-tauri/android/WebViewCheck.kt` | `update-an-old-android-webview` |

`src/routes/-components/transfers/peer-selector.tsx` has a device picker that no screen uses, so it has no flow.
