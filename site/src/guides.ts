export type Section = {
  title: string;
  text?: string;
  code?: string;
  items?: string[];
  link?: { label: string; href: string; external?: boolean };
};
export type Guide = {
  slug: string;
  navGroup: string;
  navTitle: string;
  group: string;
  title: string;
  summary: string;
  sections: Section[];
};
export const guides: Guide[] = [
  {
    slug: "getting-started",
    navGroup: "GETTING STARTED",
    navTitle: "Getting started",
    group: "GETTING STARTED",
    title: "Getting started",
    summary: "Two devices. One direct connection. Your files where they belong.",
    sections: [
      {
        title: "01. Open Dukto on both devices",
        text: "Use the same version on both devices and keep Dukto open so they can connect through the options available to them.",
      },
      {
        title: "02. Choose where to send",
        text: "Available devices appear through supported discovery or connection methods. Select a destination, then choose the files or folders you want to share.",
      },
      {
        title: "03. Approve on the receiving device",
        text: "Review the sender and the items before accepting. A transfer completes after the destination confirms receipt. Files are saved in the destination folder configured in the app.",
      },
      {
        title: "Prefer the terminal?",
        text: "Start a receiver on one device and discover its ID from the sender. The CLI uses the same transfer protocol as the app.",
        code: "# On the receiving device\ndukto receive --destination ./received\n\n# On the sending device\ndukto peers\ndukto send --peer DESTINATION_ID -- ./photo.jpg",
      },
    ],
  },
  {
    slug: "installation",
    navGroup: "GETTING STARTED",
    navTitle: "Installation",
    group: "GETTING STARTED",
    title: "Installation",
    summary: "Choose the app for everyday use or the CLI for your workflow.",
    sections: [
      {
        title: "Availability",
        text: "Dukto is on Google Play for Android and on the App Store for iPhone, iPad, and Mac. GitHub Releases has the installers for macOS, Windows, and Linux, and the CLI.",
        link: {
          label: "GitHub Releases",
          href: "https://github.com/djalmajr/dukto/releases",
          external: true,
        },
      },
      {
        title: "macOS",
        text: "Install Dukto Share from the Mac App Store, or open the DMG from GitHub Releases and move Dukto to Applications. For the DMG, choose the build for Apple Silicon or Intel.",
        link: {
          label: "Mac App Store",
          href: "https://apps.apple.com/app/id6813764742",
          external: true,
        },
      },
      {
        title: "Windows",
        text: "Run the EXE installer and follow its steps. Allow access to private networks when Windows asks so devices can be discovered and receive files. Evaluation builds may not be signed with Authenticode.",
      },
      {
        title: "Linux",
        text: "Use the DEB package on compatible Debian or Ubuntu distributions. The AppImage is a portable alternative. After downloading it, make the file executable and launch it.",
        code: "chmod +x Dukto*.AppImage\n./Dukto*.AppImage",
      },
      {
        title: "Android",
        text: "Install Dukto from Google Play. It needs Android 8 or later, and updates come from the store.",
        link: {
          label: "Google Play",
          href: "https://play.google.com/store/apps/details?id=app.dukto",
          external: true,
        },
      },
      {
        title: "iPhone and iPad",
        text: "Install Dukto Share from the App Store. It needs iOS or iPadOS 15 or later, and updates come from the store.",
        link: {
          label: "App Store",
          href: "https://apps.apple.com/app/id6813764742",
          external: true,
        },
      },
      {
        title: "Use the dukto command",
        text: "The CLI archive contains dukto (dukto.exe on Windows). Extract it into its own folder and add that folder to PATH. Do not replace the desktop app executable, which uses the same name. Source builds produce dukto-cli; run it directly or copy it to a separate folder as dukto.",
      },
      {
        title: "Build the CLI",
        text: "Install Rust and the build tools for your platform, then run this command from the repository root. The CLI does not require a WebView.",
        code: "cargo build --manifest-path src-tauri/Cargo.toml --no-default-features --features cli --bin dukto-cli --release\n\n# The binary is written to src-tauri/target/release/",
      },
    ],
  },
  {
    slug: "files-and-folders",
    navGroup: "USING DUKTO",
    navTitle: "Files and folders",
    group: "USING DUKTO",
    title: "Files and folders",
    summary: "Send a single document or a whole folder while keeping its structure.",
    sections: [
      {
        title: "One or more items",
        text: "The CLI accepts files, folders, and mixed selections in one command. Folders are traversed recursively, including subfolders and empty directories.",
        code: "dukto send --peer ID -- ./report.pdf\ndukto send --peer ID -- ./a.txt ./b.txt\ndukto send --peer ID -- ./project\ndukto send --peer ID -- ./photos ./documents\ndukto send --peer ID -- ./note.txt ./photos ./documents",
      },
      {
        title: "Names and conflicts",
        text: "Existing files are kept. New files use an available conflict name rather than overwriting them. Invalid names are normalized for cross-platform compatibility, and symbolic links are skipped.",
      },
      {
        title: "Receive with Dukto out of sight",
        items: [
          "macOS and Windows: Dukto stays in the menu bar or the system tray after you close the window, and keeps receiving. Turn this off in Settings to quit with the window.",
          "Linux: turn on the same option in Settings. It needs a desktop with a system tray.",
          "Android: turn on Receive in the background in Settings. Android shows a permanent notification while it is on.",
          "iPhone and iPad: keep Dukto on the screen. The system pauses apps that are not visible.",
        ],
      },
      {
        title: "Notifications",
        text: "Dukto can notify you of each incoming request and each received transfer while you use another app. On Android, you can accept or reject the request on the notification. On an iPhone or iPad, requests do not arrive while you use another app, so there is no notification for them. Android and iOS ask for permission after your first completed transfer, or when you turn on an option that needs it. You can turn notifications off in Settings.",
      },
      {
        title: "If a transfer is canceled or fails",
        text: "Incomplete files are received into a temporary file and are removed if the transfer ends before completion. If the system ends Dukto during a transfer, a file whose name starts with .dukto-partial- can stay in the destination folder. Dukto deletes it the next time it receives a file in that folder, if the file has not changed for more than one hour. You can also delete it yourself. macOS, Linux, and Android hide it by default. Fully received files remain in place. Dukto does not resume interrupted transfers; send the items again and verify the receiver's completion status.",
      },
    ],
  },
  {
    slug: "cli",
    navGroup: "USING DUKTO",
    navTitle: "CLI reference",
    group: "USING DUKTO",
    title: "CLI reference",
    summary: "Use the same direct transfer engine with commands that fit your scripts.",
    sections: [
      {
        title: "Discover devices",
        code: "dukto --json peers --timeout 10",
        text: "The output lists the ID, name, platform, addresses, port, and protocol version of receivers discovered through mDNS.",
      },
      {
        title: "Receive",
        code: "dukto --name Studio receive --destination ./received --port 4243",
        text: "By default, the CLI asks for approval for each incoming transfer. Use a different port from the desktop app when both run on the same computer.",
      },
      {
        title: "Explicit automation",
        code: "dukto --json receive --destination ./received --port 4243 --accept --once",
        text: "--accept authorizes incoming transfers for this process only. --once exits after one attempt. Without an interactive terminal, --accept is required. Use a dedicated destination folder for tests.",
      },
      {
        title: "Send by ID or address",
        code: "dukto send --peer ID -- ./folder\n\n# Use an address if discovery is unavailable\ndukto send --address 192.168.0.16:4243 -- ./folder",
        text: "Use an IPv4 address. --timeout sets the total send deadline in seconds (default: 300). On a receiver, it limits each active connection, not idle wait time.",
      },
      {
        title: "Read the result",
        text: "--json emits one JSON event per line. A sent event includes acknowledged: true only after the receiver confirms completion. Exit code 0 means success; failures return a nonzero code. A continuous receiver reports receive_error and continues. Use --data-dir to isolate device identity data.",
      },
    ],
  },
  {
    slug: "network-and-discovery",
    navGroup: "UNDERSTAND THE FLOW",
    navTitle: "Network and discovery",
    group: "UNDERSTAND THE FLOW",
    title: "Network and discovery",
    summary:
      "Dukto connects devices directly, using local discovery when they share a network and an address when needed.",
    sections: [
      {
        title: "Connection and discovery",
        text: "Discovery uses mDNS on UDP port 5353. Transfers use QUIC on the UDP port announced by the receiver (4242 by default). Guest networks, Wi-Fi isolation, VPNs, or firewalls may prevent devices from finding each other.",
      },
      {
        title: "A device does not appear",
        items: [
          "Keep the receiver running and confirm both devices use compatible protocol versions. On an iPhone or iPad, Dukto must be on the screen.",
          "Confirm the devices are not on isolated or guest networks.",
          "Check that the firewall allows mDNS and the receiver's UDP port.",
          "Use --address in the CLI to separate discovery problems from transfer problems.",
        ],
      },
      {
        title: "Virtual machines and WSL",
        text: "Virtual network adapters may block multicast or make a guest unreachable from other devices. Configure the VM or WSL networking mode and firewall to allow mDNS and the receiver's UDP port. If discovery is unavailable, use the receiver address with the CLI.",
      },
      {
        title: "Each environment has its own identity",
        text: "Separate operating-system environments have separate Dukto identities, even when they share a hostname or IP address. Use a distinct receiver port when two instances run on the same machine.",
      },
    ],
  },
  {
    slug: "privacy",
    navGroup: "UNDERSTAND THE FLOW",
    navTitle: "Privacy and security",
    group: "UNDERSTAND THE FLOW",
    title: "Privacy and security",
    summary:
      "Dukto transfers files with end-to-end encryption. Internet invitations may use temporary rendezvous and relay services.",
    sections: [
      {
        title: "Who operates Dukto",
        text: "Dukto is developed and maintained by Djalma Júnior. Questions about this policy or Dukto's data practices can be sent to contato@djalmajr.dev.",
      },
      {
        title: "Data collection",
        text: "Dukto does not require an account and has no advertising or tracking SDKs. It does not send file contents, file names, advertising identifiers, or crash reports to the developer. For internet invitations, Dukto-operated services process temporary connection information, including source IP addresses, temporary endpoint IDs, invitation state, timing, connection duration, and traffic volume. This information is used to connect devices and limit abuse, not for advertising or tracking.",
      },
      {
        title: "Usage information (optional)",
        text: "Sharing usage information is off until you accept it. The app asks once, and you can change your answer in Settings. If you accept, Dukto sends totals at most once a day: the app version and the operating system, that the app was used in the day and in the month, whether a device was found, how many transfers were completed, canceled, or failed and the general reason, and whether they used the local network, a direct internet connection, or our relay. We use the totals to decide what to test and fix first. They never include your name, files, file names, device names, or a code that identifies your device. The service runs on our own server, which uses your IP address only to answer the request and to limit repeated requests. We do not store the IP address, and the totals of everyone are added together.",
      },
      {
        title: "Encrypted transfer",
        text: "On a local network, content travels directly to the selected device. Internet transfers prefer a direct connection but may relay encrypted bytes through a Dukto-operated service when a direct path is unavailable. A transfer can expose the selected files, file names, device name, device identifier, network address, and transfer metadata to the participating devices. The rendezvous and relay services cannot read file contents or file names.",
      },
      {
        title: "Device access and permissions",
        text: "Dukto uses network access and Wi-Fi multicast to discover and connect to nearby devices. Internet invitations use a short-lived connection service. The app uses notifications to alert you about incoming and received transfers. On Android, the optional background receiving runs a service that shows a permanent notification while it is on. Files are accessed only when you select them for sending or choose where received files are saved.",
      },
      {
        title: "Approval and trust",
        text: "The graphical app asks you to approve each incoming transfer. The CLI requires explicit --accept for automatic receiving. Dukto does not currently provide persistent pairing or a trusted-device list. Display names and advertised IDs are self-reported labels, not proof of a person's identity.",
      },
      {
        title: "Storage, retention, and deletion",
        text: "Settings and received files remain on your devices until you change or delete them. You can delete received files with your operating system, clear local app data, or uninstall Dukto. Internet invitations, their encrypted connection envelopes, and relay admission records are temporary and expire or are consumed; they are not a cloud copy of your files. Dukto has no developer-side account or transfer history to delete. Usage totals are deleted after 24 months. Backup copies can keep them for up to 7 more months. Turning the option off erases the totals that were not sent yet. Totals that were already sent cannot be deleted one by one, because nothing connects them to you. For questions about service-side connection information, contact contato@djalmajr.dev.",
      },
      {
        title: "Children",
        text: "Dukto is a general-purpose utility and is not directed to children under 13. The app does not knowingly collect personal data from children.",
      },
      {
        title: "Protocol compatibility",
        text: "Protocol 0.2 requires a receipt containing the transfer ID, item count, and byte count. Update the sender and receiver together. Older applications using protocol 0.1 are not compatible with this receipt.",
      },
      {
        title: "Policy updates",
        text: "This policy is effective December 25, 2026. Material changes will be published on this page with an updated effective date.",
      },
    ],
  },
  {
    slug: "troubleshooting",
    navGroup: "UNDERSTAND THE FLOW",
    navTitle: "Troubleshooting",
    group: "UNDERSTAND THE FLOW",
    title: "Troubleshooting",
    summary:
      "Check network access, protocol compatibility, and transfer status when something goes wrong.",
    sections: [
      {
        title: "Discovery and connection",
        items: [
          "Confirm both devices are connected to a network that allows local multicast.",
          "Allow UDP 5353 for mDNS discovery and the receiver's announced UDP port for QUIC transfers.",
          "Use the CLI --address option to test a transfer without relying on discovery.",
        ],
      },
      {
        title: "Transfer declined or failed",
        text: "The receiver must approve each incoming transfer. Check the receiver's transfer card or CLI output for the final result. A successful sender result requires a completion receipt from the receiver.",
      },
      {
        title: "Canceled transfers",
        text: "Canceling a transfer removes its incomplete staged file at the destination. Files that were fully received before cancellation and files that existed before the transfer are preserved. Dukto does not resume an interrupted transfer.",
      },
    ],
  },
];
