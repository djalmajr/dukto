# Dukto App UI

This document defines the community-facing interaction and layout contract for the application across desktop and mobile platforms.

## Desktop and touch layouts

Desktop and phones share the same components and colors but not the same sizes. Android and iOS set `data-touch` on the root element, and the `touch:` Tailwind variant applies the touch size. Choose the layout from the platform, never from the pointer type or window width, so that a Windows laptop with a touchscreen keeps the desktop layout.

| Element | Desktop | Android and iOS |
|---|---|---|
| Buttons and text fields | 32 pixels high, 12-pixel text, 6-pixel radius | 44 pixels high, 14-pixel text, 8-pixel radius |
| Icon buttons | 28 pixels, 16-pixel icon | 44 pixels, 20-pixel icon |
| Segmented controls | 32 pixels high | 44 pixels high |
| Switches | 32 by 18 pixels, 4-pixel radius, 2-pixel radius on the thumb | Same size, with a 44-pixel row |
| Menu items | 30 pixels high, 168-pixel menu | 44 pixels high, 236-pixel menu |
| Dialogs | Centered, 12-pixel radius | Bottom sheet with a drag handle |

The button that closes a sheet is 44 pixels with a 28-pixel icon, because the close glyph fills only half of its box. The one that closes a message stays 28 pixels on touch layouts and extends its touch area to 44 pixels without changing the visible size.

Buttons have two main styles. The primary button is the main action of a screen or dialog, and there is at most one. Outlined buttons cover everything else and use the card surface. In a pair, the outlined button comes first and both share the available width.

The page covers the whole screen on touch layouts, including the area behind the status bar, so every edge must add the matching `safe-area-inset` value. With an Android WebView older than 140, the activity reserves that space instead and the insets are zero.

The Android system bars follow the theme of the page, not the one of the system: the page sends its theme to `SystemBarsPlugin`, which sets the color of the icons and, with a WebView older than 140, the background.

## Window and title bar

- Start at 600 logical pixels wide. Allow horizontal resize from 480 to 640 pixels on desktop.
- Allow vertical resizing down to 360 pixels and scroll the content vertically when needed.
- Preserve native window controls and disable maximize on desktop.
- Keep the title bar 45 pixels high with a muted surface and bottom border.
- Center the local device name and hostname.
- Place the settings gear on the right on macOS, iOS, Android, and Linux, and on the left on Windows.
- On Android and iOS, use a 60-pixel header on the page background: the Dukto mark, the device name over its hostname, then three actions: open folder, add peer, and settings. The name and the hostname end in an ellipsis when they do not fit, so that the actions stay whole on a screen 320 pixels wide. The mark is 28 pixels, has no background, and follows the main text color in light and dark themes.
- Place the circular add-peer action immediately to the left of settings on macOS, iOS, and Android, and immediately to the right of settings on Windows and Linux. The open-folder action goes on the outer side of the add-peer action: to its left on macOS, iOS, and Android, and to its right on Windows and Linux.
- Use Carbon icons throughout the application UI. The internet-peer action and internet platform marker use `carbon:direct-link`.
- The open-folder action opens the configured receive destination in the file manager of the system: the native one on desktop, the files app on Android, and the Files app on iPhone and iPad. When it cannot open, a message says so for a few seconds. On a phone, the second half of a double tap does not open it again.
- Title-bar icon buttons stay transparent at rest and use the same subtle neutral hover surface as dialog close controls.
- In the tray, macOS and Omarchy show only the logo, in the color of the system bar. Windows and other Linux desktops show the app icon. It has straight arrows, because the bar shows it at 13 pixels, where the arrows of the logo blur.
- Preserve space for native macOS traffic lights. Windows uses custom minimize, disabled-maximize, and close controls on the right when native decorations are disabled.

## Content and host cards

- Use 16 pixels of horizontal content padding and 24 pixels of vertical padding, or 16 above the content on touch layouts.
- Separate host cards by 8 pixels, or 10 on touch layouts.
- Cards use a 12-pixel radius, a neutral 1-pixel border, and a subtle shadow.
- A host header uses 14-pixel padding, a 40-pixel platform tile, a 22-pixel glyph, and a 12-pixel gap.
- Use bundled Inter with the included SIL Open Font License. Host names are 14/20 semibold; hostnames and file details are 12/16 and muted.
- Long names must not widen the window or permanently hide actions.
- Use shared semantic theme tokens for light and dark modes. Small colored text uses the `error-foreground` and `success-foreground` tokens, which keep at least 4.5:1 contrast on cards and on muted surfaces; do not use `destructive` for text. `muted-foreground` keeps the same contrast on muted surfaces.
- When no device is available, center the illustration, a short title, and one line of help.

The prototype's peers and files are examples. The product shows discovered peers and actual selected items.

When iOS refuses the local network and the list is empty, the empty state changes its title and hint and shows an outlined Open settings button below them. The button opens the page of Dukto in the system settings. Only the answer of the system shows this message, never the time without devices, so it does not flash when Dukto opens. It leaves by itself when the person returns with the permission, and any device in the list, nearby or by invitation, takes its place. When the settings cannot open, a message says so below the button, which stays.

## Host-scoped actions

Every file action belongs to a specific available host. The vertical ellipsis on that host contains Add files and Add folders. Do not add a global file-selection toolbar.

Each host has an independent incremental draft, deduplicated by full path. Send, cancel, and item removal affect only that host. Canceling a native picker preserves the draft. Picker results remain attached to the host that opened it. When a host leaves discovery, discard its draft and pending picker results; never assign them to a different host.

Drops target the host card under the pointer. Highlight that card with the drop surface and a 2-pixel blue outline, and replace its hostname with the drop instruction. Ignore drops outside host cards.

## Host ordering

The entire host header is the drag surface, including the icon, device name, hostname, and surrounding blank area. The ellipsis remains an interactive control with its own action.

Show a preview of the host card under the pointer and reorder the list as the preview moves. Commit the new order on drop. Escape or pointer cancellation restores the prior order. Clicking a host header focuses it and shows a subtle background highlight, without a heavy outline. Keyboard Up and Down reorder that host and preserve its focus; keep transfer boxes and drafts attached to stable host IDs.

## Transfer preview

- Expanded content sits below the host header without a divider, with 14-pixel padding. It sits above the transfer boxes, and the transfer boxes keep their order.
- The selected files are a bordered list headed by the item count and total size. It is at most 208 pixels high and scrolls independently.
- When the first chosen file arrives and Send is not whole in view, the list scrolls just enough to show Send, without animation. Nothing scrolls when Send is already whole in view, when the choice changes from one file to another, or by progress. The focus does not move because of the scroll.
- File and folder icons are 16 pixels.
- Cancel and Send share the width of the card with an 8-pixel gap.
- File removal is always visible.
- While an internet connection is sending or receiving, Send is disabled and a line above Cancel and Send says to wait for the current transfer to finish. The line uses the secondary-text style, Send points at it, and the line is announced once when it appears. When Send becomes disabled, the focus moves to Cancel; when Send becomes active again, the focus stays where it is. A local-network card has no such line: Send works while another transfer runs.

## Transfer boxes

Each transfer is a box in the card of its device, with its summary, its files, and its actions. The newest is on top, and a change of state never changes the place of a box.

- A box uses the muted surface, an 8-pixel radius, and 12-pixel padding. Boxes are 8 pixels apart.
- **Summary:** a 14-pixel title with the arrow of the direction and the count, such as "Receiving 3 files", "2 files received", or "1 of 2 files sent". Below it, in 12 pixels, are the bytes and the speed, the total size, or the reason of a failure. Say "items" when one of them is a folder. The title is the plain state, such as "Receiving..." or "Failed", while the list of items is missing or not whole, and after a failure in which no item or every item had finished. A device that receives can get the list one item at a time, and the screen reader hears one change when it is whole. The title is green after a success and red after a failure.
- **Separator:** a line from edge to edge below the summary. While the transfer runs, the 4-pixel bar of the total takes its place: blue for sending, green for receiving. While it waits for confirmation, the bar pulses and there is no list.
- **Files:** one line for each selected top-level file or folder, with its icon, its name, and its state on the right: "Waiting", the percentage, or the size with a check mark. After a failure, the ones that did not finish say "Not sent" or "Not received". There is no bar for each item, but each one keeps its progress for screen readers. Keep same-named items independent by their stable transfer item IDs, and finish an empty item only after an explicit completion event. The list is at most 208 pixels high and scrolls inside the box. Never show the full path.
- **Actions:** outlined buttons with text and no icon, which share the width with an 8-pixel gap. A transfer that waits or runs has Cancel. One that was sent has Dismiss, and one that was received also has Open folder. A failed one has Dismiss and, while the device is available, Try again, which sends the same items and replaces the failed box. When the folder cannot be opened, the box says so.
- When a card has more than one transfer, or chosen files, the accessible name of each button also says which transfer it is about.
- When the other device goes silent, replace the state and the speed with a text that it does not answer, and go back when it returns. Use the signal of the connection, not the bytes, because a device that writes a file to the disk also stops the bytes.
- An active transfer keeps the neutral card border. A failed one uses a red border.

The whole summary is a button that opens and collapses the box, with an arrow on the right. A collapsed box shows only the summary, without the separator. The bar of a running transfer stays at the bottom edge, and the reason of a failure is cut to one line.

- Every transfer starts open. When one finishes, it stays open and the ones that finished before it collapse, except those that the person opened or collapsed and the one with the keyboard focus.
- A running or failed transfer collapses only by hand. A collapsed one that fails opens, so that the person sees the error.
- Completed transfers stay until the person dismisses them. Dismiss all is below the boxes when two or more finished, and removes only those.
- Progress never builds a box again or takes its focus, its scroll position, or its state. Nothing opens or collapses by itself while a pointer is down on a card, unless the finger scrolls the page. A tap does nothing when another button is now under it, or when it starts in the first 300 milliseconds after a transfer begins, ends, or leaves on any card. This also applies after Dismiss, Send, or Try again, so that a double tap cannot act on two boxes. The keyboard and screen readers are not affected.

## Collapsed device card

A card with transfers has an arrow to the left of the ellipsis, which does not move. On touch layouts the centers of the two icons are 36 pixels apart: the icon sits at the right of its 44-pixel touch area. The arrow does not drag or reorder the card.

A collapsed card shows only its header, and a summary takes the place of the hostname. It can take two lines on a narrow phone. The first of these that applies is shown:

1. how many transfers failed, in red;
2. the transfer that runs with its percentage, or how many run with the percentage of all their bytes;
3. the transfer that finished, or how many did, in green.

While something runs, the bar of the total is at the bottom edge of the card: blue for sending, green for receiving, and the primary color for both.

A card starts open and only the person collapses it. It stays collapsed when transfers arrive, end, or fail, and when it loses its internet connection. It opens by itself only when the person adds files, to show Send. Without transfers, it starts again. Opening it shows each box as it was.

A screen reader hears each change of the state once, without the bytes, the speed, and the percentage. The focus never gets lost: from a button that leaves, it goes to the summary of its box; after Dismiss or Dismiss all, to the ellipsis; when the card collapses, to its arrow. Do not remove the visible focus from interactive controls.

## Dialog behavior

On desktop, Settings, updates, and the internet-peer dialog each occupy 80% of the available window width, with no component-specific maximum-width cap. Incoming transfer requests are 360 pixels wide.

On Android and iOS every dialog is a sheet attached to the bottom edge, with 20-pixel top corners. Dragging the handle down closes it, except for incoming requests. The sheet stays above the on-screen keyboard and the system navigation area, and opening it does not focus a text field. On every platform, a screen reader also gets the toasts while a dialog is open: keep their live region on the page and out of what the dialog hides. Every toast appears 12 pixels below the title bar, or the header of a phone, with or without a dialog open. It never appears at the bottom, where it would cover the actions of a sheet and look like a different kind of message.

All app dialogs use the same neutral black, 40%-opacity overlay with a subtle blur in both light and dark themes. Do not override the overlay per dialog.

On macOS, the system draws the buttons of the window above the page. There, every dialog is centered in the space below the title bar and never enters it. What does not fit scrolls inside the dialog.

All desktop dialog surfaces use the same 12-pixel corner radius and 20-pixel content padding at every window size. Keep these values in the shared dialog component, not in individual dialogs.

Settings has an overlay and closes through its close control, a click on the overlay, or Escape. On iPhone and iPad the destination folder is fixed, so Settings names the folder in the Files app and shows no Change action.

When the system of a phone does not allow notifications, the switch that needs them stays off, with a message below it and an outlined Open settings button as wide as the row. The button opens the notification settings of Dukto in the system. It appears only after the person tried to turn the switch on and the system refused, never in place of the question of the system. The permission is the same for both switches, so either button serves every switch that the person tried. When the person returns with the permission, those switches go on by themselves. Closing Settings gives up the change of Receive in the background. The choice of Notifications is saved before the system answers, so it goes on when the permission arrives, also with Settings closed. When the screen cannot open, the message says so and the button stays.

Incoming transfer requests show the sender's platform, name, and hostname. They require an explicit accept or reject action, have no close control, and do not dismiss through the overlay.

The usage-information question has no close control and does not dismiss through the overlay or a sheet drag. It appears once per list version, after the startup check of updates, behind incoming requests and the update dialog, and it waits for Settings and the internet dialog. Escape and Back answer "No, thanks", and a press that began before it appears does not answer it. The header is one paragraph with the why sentence in the muted color and the never sentence in the foreground color, outside the scroll area. Only the middle scrolls, so the title, its text, and the two outlined buttons stay in view; when it scrolls, the scroll area gets 12 pixels of padding and a line below it. The list is a bordered box with a muted header row on desktop and, on touch layouts, the list heading above the same box with the item in medium weight and the reason below it; explicit table roles keep each item with its reason for a screen reader on both layouts. A failed save keeps the dialog open with the operation message, and the Settings switch below the background row shows the same saved answer.

Place the outlined Check for updates action directly below the background receiving row. Keep the Settings footer informational, with the current version aligned left and Privacy aligned right. A successful manual check that finds no update appears as a transient toast; never persist that message in the dialog or show it after an automatic startup check.

In the update dialog, the release notes render as formatted text rather than raw Markdown: headings sit at the same 12 pixels with 18-pixel lines as the body in medium weight, lists keep a visible marker with a 16-pixel indent, items are 4 pixels apart and blocks 8, the first block starts with no space above it, long words and code wrap instead of a horizontal scroll, and anything outside the small Markdown subset, HTML included, stays plain text.

Create and join internet invitations in a dismissible dialog opened from the title bar. It shows one step at a time: create or paste an invitation, then share the one created here. Create and Connect show an inline spinner while their operation is pending. Cancel invite uses the outlined button treatment, and successful link copying appears as a transient toast. So does the notice that the other person disconnected; a lost connection is an error and stays until the next action. Show the QR code at the size of its image, which gives each module 2 pixels and includes the light margin. An invitation that was used, has expired, or was canceled leaves the field after its error, and a link stays when the network fails before the invitation is used.

After authentication, close the dialog and show the internet peer in the host list until the connection fails, either app exits, or the user explicitly disconnects it. Invitation expiry only limits admission and must never expire an authenticated session. Show Direct or Via server as a compact badge beside the peer name, not as a separate status row, and place Disconnect in the peer ellipsis menu. While a transfer waits or runs, the actions that add items are disabled and Disconnect stays available. Disconnect removes the card with its transfers on both devices, and the other one shows that the person disconnected. A device that is also on the local network keeps its card and its transfers. After a lost connection, a card with transfers stays. When a card that has the focus leaves, the page content takes it.

When a dialog closes, the focus returns to the control that had it before. If that control is gone or disabled, the focus goes to the dialog below, then to what had the focus before that one, then to the page content. While a dialog is open, Tab and Shift+Tab stay inside it. If the control that has the focus is disabled or goes away while the dialog is open, the focus goes to the dialog itself. Every text field and segmented control takes its accessible name from its visible label.

With a card menu open, Back closes the menu and stays on the same page. The next Back does what it did with no menu open. Closing a menu another way takes its history step away, so Back does not open it again.

When a dialog or a menu closes, a press that starts in the next 300 milliseconds does nothing, without any visual change, so the second half of a double tap cannot press what was behind it. Neither does a press that was already down. The time counts from when the pointer goes down. The keyboard, screen readers, and scrolling keep working, and a press right after the keyboard closes the dialog works. Keep this in the shared dialog and menu components, not in individual controls.

The description of an incoming request includes the sender, the item count, and the size. When the queue moves to the next request, the focus goes to the dialog itself, so a repeated key press cannot answer a request that was not read yet. Holding Enter or Space down activates a button only once. Every request ignores Accept and Reject for its first 500 milliseconds, without any visual change, so a click that was already on its way cannot answer it. With a pointer, the time counts from when it goes down. An answer that fails shows its error on its own request, or on the page when another request has taken its place.

Use native file selection and drag and drop while keeping all actions accessible by keyboard.

## Website header

Use a compact 32-pixel logo and 24-pixel wordmark. On compact layouts, show only the logo and download icon, retaining accessible names. Keep navigation links visible after compacting the controls; use the menu button only at narrow widths where the links and controls no longer fit. Keep light and dark themes consistent.

The website mobile navigation is a compact dropdown aligned with its menu button. Size it to its links with modest padding; do not stretch it across the viewport or repeat the download action inside it.

Keep the website navigation centered independently of the logo and action controls whenever there is room. Icon-only download buttons have no text-spacing margin on the icon.

Header icon-only action buttons use 32-by-32-pixel boxes matching the logo, with centered glyphs.

Download cards follow their content height without stretching empty space. Package rows use labeled icon-only download actions, and installation guides are plain links.

The CLI download section places its introduction above three platform cards in a single row, stacking on narrow screens; avoid a two-column grid that leaves an empty fourth cell.

The header download link indicates the active Downloads page with the navigation accent and a subtle background, including its icon-only state.

Use the Lucide cloud-download glyph consistently for website download actions in the header, calls to action, desktop packages, and CLI archives.

Downloads belongs in the main website navigation alongside Home and Documentation, with the same active-link treatment. It is not a separate header action. This supersedes the earlier icon-only header download treatment.
