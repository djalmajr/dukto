# Dukto 0.3.1

- Read the QR code of an internet invitation on any screen. On many computers, its squares were too small to read.
- See each transfer in its own box, with its files and its actions, and collapse the boxes or the whole card of a device. A received transfer has a button that opens the folder.
- See "The other device disconnected." when the person there ends an internet connection, if that device also has this version. Before, it looked like a lost connection.
- Find every message in the same place, just below the header. Before, some appeared at the bottom of the window.
- On a phone, open the folder with the received files from the header of Dukto.
- On a phone that does not allow notifications, go from Settings to the notification settings of the system. When you return with them allowed, the option that you tried goes on.
- On an iPhone or iPad that does not let Dukto use the local network, the empty list says so and has a button that opens the settings. When you return with Local Network on, your devices appear.
- On Android, read the time, the battery, and the navigation buttons when Dukto and the phone use different themes. With the System theme, Dukto also changes at once with the phone.
- Fixed: on Android, an internet connection could stay at "Connecting…" forever, from an invitation created or opened there.
- Fixed: on a slow mobile network, Dukto could give up on an internet connection after a few seconds and lose the invitation. It now waits up to 30 seconds for each step.
- Fixed: an internet transfer could stop with "Connection lost" when a phone changed between mobile networks or had a weak signal. It now waits up to 90 seconds for the network to return, when both devices have this version.
- Fixed: after an internet connection failed halfway, the device that created the invitation could refuse every other one until Dukto opened again.
- Fixed: on Android, Dukto could close by itself when it took more than 10 seconds to open.
- Fixed: on an iPhone or iPad, the menus of the devices could stop working when you went to another app with the photo or file picker open.
- Fixed: on Windows for ARM processors, the installer could fail when Dukto was open.
- Fixed: cancelling at the very end of a transfer showed a failure on the other device.
- Fixed: cancelling or quitting during a transfer could leave a hidden, incomplete file in the destination folder.
- Fixed: the second tap of a double tap could press a button behind a dialog that had just closed.
- Fixed: on the command line, `send --peer` and `peers` could stop with "timed out waiting on a channel" when many devices were on the network.
- Command line: a request to receive files now waits 60 seconds for your answer, as in the app. Before, it waited 5 minutes.

## Downloads

This release contains desktop installers and standalone command-line archives for macOS, Windows, and Linux. The macOS desktop apps are Developer ID signed and notarized. Windows setup files are unsigned. The desktop updater verifies Dukto's signed update payloads.

Mobile releases follow their respective store review processes. Update both devices when possible for the full transfer experience.
