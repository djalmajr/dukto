# Coverage: Devices

See [how to read this map](README.md).

## find-nearby-device

[Find a nearby device](../flows/devices/find-nearby-device.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | gap | e2e |  |  | Open the app with no peers and read both texts. |
| C2 | test | unit | `src/stores/peers.test.ts` | `hydrates existing peers and preserves updates arriving during the snapshot` |  |
| C2 | test | rust | `src-tauri/src/discovery/mdns.rs` | `register_and_browse_finds_peer` | Skipped on CI |
| C2 | test | rust | `src-tauri/src/discovery/mdns.rs` | `discovers_peer_arriving_after_thirty_seconds` | Skipped on CI |
| C3 | test | rust | `src-tauri/src/discovery/mdns.rs` | `explicit_shutdown_announces_peer_removal` | Skipped on CI |
| C3 | test | rust | `src-tauri/src/discovery/mdns.rs` | `replacement_alias_cancels_pending_removal` |  |
| C3 | test | rust | `src-tauri/src/discovery/mdns_ios.rs` | `device_is_removed_when_it_leaves_and_found_when_it_returns` | Runs on macOS |
| C4 | test | rust | `src-tauri/src/discovery/mdns.rs` | `does_not_discover_self_via_broadcast` | Skipped on CI |
| C5 | test | unit | `src/utils/device-hostname.test.ts` | `hides the mDNS local suffix from user-visible device names` |  |
| C5 | test | contract | `src/routes/-components/peers/peer-card-hostname-contract.test.ts` | `formats the visible hostname instead of exposing the mDNS suffix` |  |
| C6 | gap | tear-model-rust |  |  | Drive DiscoveryState with several aliases, interfaces, and the removal grace period. |
| C7 | test | rust | `src-tauri/src/discovery/mdns_ios.rs` | `an_empty_network_or_another_failure_is_not_a_refusal` | Runs on macOS |
| C7 | test | rust | `src-tauri/src/discovery/mdns_ios.rs` | `the_open_question_of_the_system_is_not_a_refusal` | Runs on macOS, with a simulated refusal and app state |
| C7 | test | rust | `src-tauri/src/discovery/mdns_ios.rs` | `a_refusal_that_arrives_after_the_question_closes_does_not_count` | Runs on macOS, with a simulated refusal and app state |
| C7 | test | unit | `src/stores/local-network.test.ts` | `a page that opens after the refusal reads it, and the permission takes it away` |  |
| C7 | test | unit | `src/stores/local-network.test.ts` | `a change that arrives during the reading wins over the older value` |  |
| C7 | test | unit | `src/stores/local-network.test.ts` | `without a refusal, or on another system, there is no warning` |  |
| C7 | test | e2e | `tests/e2e/phone.e2e.ts` | `find-nearby-device: an iPhone that refuses the local network says so and opens the settings of Dukto once` | In the page of a phone, with a simulated native side |
| C7 | test | e2e | `tests/e2e/phone.e2e.ts` | `find-nearby-device: no other system shows the message about the local network` | In the page of a phone, with a simulated native side |
| C7 | test | e2e | `tests/e2e/phone.e2e.ts` | `find-nearby-device: the message about the local network fits in a small iPhone` | In the page of a phone, with a simulated native side |
| C7 | gap | e2e |  |  | Checked by hand on an iPhone 13: no message while the question of the system was open, and the message after the refusal. |
| C8 | test | e2e | `tests/e2e/phone.e2e.ts` | `find-nearby-device: an iPhone that refuses the local network says so and opens the settings of Dukto once` | In the page of a phone, with a simulated native side |
| C8 | gap | e2e |  |  | Checked by hand on an iPhone 13: a double tap opened Settings once. The page was not recorded. |
| C9 | test | rust | `src-tauri/src/discovery/mdns_ios.rs` | `devices_come_back_when_the_person_allows_the_local_network` | Runs on macOS, with a simulated refusal |
| C9 | test | rust | `src-tauri/src/discovery/mdns_ios.rs` | `the_warning_leaves_without_any_device_on_the_network` | Runs on macOS, with a simulated refusal |
| C9 | test | rust | `src-tauri/src/discovery/mdns_ios.rs` | `this_device_is_announced_when_the_person_allows_the_local_network` | Runs on macOS, with a simulated refusal |
| C9 | test | e2e | `tests/e2e/phone.e2e.ts` | `find-nearby-device: an iPhone that refuses the local network says so and opens the settings of Dukto once` | In the page of a phone, with a simulated native side |
| C9 | gap | e2e |  |  | Checked by hand on an iPhone 13: the permission was turned on in Settings, and the devices were back on return. |
| C10 | test | e2e | `tests/e2e/phone.e2e.ts` | `find-nearby-device: the message about the local network only takes the place of an empty list` | In the page of a phone, with a simulated native side |

## reorder-devices

[Reorder devices by dragging](../flows/devices/reorder-devices.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | unit | `src/routes/-helpers/peer-order.test.ts` | `moves up and down, without duplicating IDs` |  |
| C1 | gap | e2e |  |  | Drag with the pointer and read the order. The fixture tests/ui/host-order.html covers it only by hand. |
| C2 | gap | e2e |  |  | Press Escape during a drag and compare the order. |
| C3 | test | unit | `src/routes/-helpers/peer-order.test.ts` | `discovery order does not replace the saved order; new hosts append` |  |
| C3 | test | unit | `src/routes/-helpers/peer-order.test.ts` | `move preserves absent hosts and restores their position when they return` |  |
| C3 | test | rust | `src-tauri/src/state/settings.rs` | `save_and_load_roundtrip` |  |
| C4 | test | unit | `src/routes/-helpers/peer-order.test.ts` | `a host disappearing during drag cannot insert or remove a different host` |  |
| C5 | gap | unit |  |  | Make set_peer_order fail and check the message and the order. |
| C6 | test | unit | `src/utils/hold-to-drag.test.ts` | `a finger that slides scrolls the list and starts no drag` | The rule only |
| C6 | gap | e2e |  |  | Checked by hand on an Android 16 emulator and an iPhone simulator with 12 devices, because the end-to-end runner has no finger. |

## collapse-a-device

[Collapse the card of a device](../flows/devices/collapse-a-device.md)

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the header says what happens, and only the person opens it` |  |
| C2 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the header says what happens, and only the person opens it` |  |
| C2 | test | unit | `src/routes/-components/peers/transfer-summary.test.ts` | `a collapsed card gives a failure first, and the bar of what still runs` |  |
| C3 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the header says what happens, and only the person opens it` |  |
| C4 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the card opens when files are added, to show Send` |  |
| C4 | test | e2e | `tests/e2e/internet.e2e.ts` | `collapse-a-device: the internet card opens for new files and stays collapsed without its connection` | Over the internet |
| C4 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the card opens when files are dropped on it, to show Send` | With the event of the system, not a real drag |
| C5 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the header says what happens, and only the person opens it` |  |
| C5 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the arrow takes the focus, does not reorder, and starts again without transfers` | Starting again |
| C6 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the arrow takes the focus, does not reorder, and starts again without transfers` | The focus and the arrow keys |
| C6 | gap | e2e |  |  | Hold the arrow with a finger and drag. The end-to-end runner has no finger. |
| C7 | test | e2e | `tests/e2e/internet.e2e.ts` | `collapse-a-device: the internet card opens for new files and stays collapsed without its connection` |  |
| C8 | test | e2e | `tests/e2e/transfer-boxes.e2e.ts` | `collapse-a-device: the header says what happens, and only the person opens it` | The text, not a real screen reader |
