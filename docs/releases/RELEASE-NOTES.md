# Dukto 0.4.0

- Choose if you want to share usage information. Dukto asks once, shows everything that it would send, and sends nothing without your yes. It never sends names, files, or an identifier of the device. You can change your answer in Settings.
- Read the QR code of an internet invitation on any screen. On many computers, its squares were too small to read.
- See each transfer in its own box, with its files and its actions, and collapse the boxes or the whole card of a device. A received transfer has a button that opens the folder.
- See "The other device disconnected." when the person there ends an internet connection, if that device also has this version. Before, it looked like a lost connection.
- Find every message in the same place, just below the header. Before, some appeared at the bottom of the window.
- On a phone, open the folder with the received files from the header of Dukto.
- On a phone that does not allow notifications, go from Settings to the notification settings of the system. When you return with them allowed, the option that you tried goes on.
- On an iPhone or iPad that does not let Dukto use the local network, the empty list says so and has a button that opens the settings. When you return with Local Network on, your devices appear.
- On Android, read the time, the battery, and the navigation buttons when Dukto and the phone use different themes. With the System theme, Dukto also changes at once with the phone.
- Over the internet, see why Send waits while another transfer runs. Before, it looked active and did nothing.
- On an iPhone, iPad, or Mac in Portuguese or Spanish, read in your language why Dukto asks for the local network.
- The 8-digit code of the internet invitation is gone, because the other person had nowhere to type it. The link and the QR code connect as before.
- Fixed: on a phone, the Send button could stay out of view after you chose the files.
- Fixed: on Android, Back with the menu of a device open could leave Dukto. It now closes the menu.
- Fixed: a new phone that received the backup of the old one could not see it in Dukto, because both had the same identity. The data of Dukto now stays out of the backups of the phone, so a new phone starts with its own settings.
- Fixed: a device with several network adapters could appear in the list before Dukto could reach it, and a transfer sent at once said that the device was unavailable.
- Fixed: the menu of a device did not open with a screen reader on macOS and Linux.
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
