import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const entrySource = readFileSync(new URL("./remote-peer-entry.tsx", import.meta.url), "utf8");
const peerCardSource = readFileSync(new URL("./peer-card.tsx", import.meta.url), "utf8");
const statusSource = readFileSync(new URL("./remote-session-status.tsx", import.meta.url), "utf8");
const listSource = readFileSync(new URL("./peer-list.tsx", import.meta.url), "utf8");
const tauriSource = readFileSync(new URL("../../../helpers/tauri.ts", import.meta.url), "utf8");
const rootSource = readFileSync(new URL("../../__root.tsx", import.meta.url), "utf8");
const internetCommandSource = readFileSync(
  new URL("../../../../src-tauri/src/commands/internet.rs", import.meta.url),
  "utf8",
);
const internetRegistrySource = readFileSync(
  new URL("../../../../src-tauri/src/state/internet_session.rs", import.meta.url),
  "utf8",
);
const sendPreviewSource = readFileSync(
  new URL("../transfers/send-preview.tsx", import.meta.url),
  "utf8",
);
const homeSource = readFileSync(new URL("../../index.tsx", import.meta.url), "utf8");
const enLocale = JSON.parse(
  readFileSync(new URL("../../locales/en.json", import.meta.url), "utf8"),
) as Record<string, string>;
const ptLocale = JSON.parse(
  readFileSync(new URL("../../locales/pt.json", import.meta.url), "utf8"),
) as Record<string, string>;
const esLocale = JSON.parse(
  readFileSync(new URL("../../locales/es.json", import.meta.url), "utf8"),
) as Record<string, string>;

describe("remote peer entry contract", () => {
  test("keeps internet actions separate from LAN discovery", () => {
    expect(listSource).toContain("<RemotePeerEntry");
    expect(listSource.indexOf("<RemotePeerEntry")).toBeLessThan(
      listSource.indexOf("when={peerEntries().length > 0 || remotePeerConnected()}"),
    );
    expect(entrySource).toContain("createInternetInvite");
    expect(entrySource).toContain("importInternetInvite");
    expect(entrySource).not.toContain("peers[");
  });

  test("opens invitation actions from a platform-aware title bar control", () => {
    const titleBarClass = rootSource.match(/<header\s+class="([^"]+)"/)?.[1];

    expect(rootSource).toContain("~icons/carbon/direct-link");
    expect(rootSource).toContain("~icons/carbon/folder-open");
    expect(rootSource).toContain('t("addInternetPeer")');
    expect(rootSource).toContain('t("openDestinationFolder")');
    expect(titleBarClass).toContain("gap-1 ");
    expect(rootSource).not.toContain("bg-background/70");
    expect(rootSource.match(/hover:bg-muted-foreground\/10/g)?.length ?? 0).toBeGreaterThanOrEqual(
      2,
    );
    expect(rootSource.match(/variant="ghost"/g)?.length).toBeGreaterThanOrEqual(2);
    // Mutation captured: moving the mobile action after Settings reverses the requested control order.
    expect(rootSource).toContain('currentPlatform === "android" || currentPlatform === "ios"');
    expect(rootSource).toContain("{(isMac || isMobile) && addInternetPeerButton()}");
    expect(rootSource).toContain("{!isMac && !isMobile && addInternetPeerButton()}");
    // Mutation captured: leaving phones out hides the only way to the received files.
    expect(rootSource).toContain("{(isMac || isMobile) && openDestinationButton()}");
    expect(rootSource).toContain("{!isMac && !isMobile && openDestinationButton()}");
    expect(rootSource.indexOf("{(isMac || isMobile) && openDestinationButton()}")).toBeLessThan(
      rootSource.indexOf("{(isMac || isMobile) && addInternetPeerButton()}"),
    );
    expect(rootSource.indexOf("{(isMac || isMobile) && addInternetPeerButton()}")).toBeLessThan(
      rootSource.indexOf('<CarbonSettings aria-hidden="true" />'),
    );
    expect(rootSource.indexOf("{!isMac && !isMobile && addInternetPeerButton()}")).toBeGreaterThan(
      rootSource.indexOf('<CarbonSettings aria-hidden="true" />'),
    );
  });

  test("merges an internet session with the authenticated application peer", () => {
    expect(tauriSource).toContain("peer: PeerIdentity | null");
    expect(entrySource).toContain("current.peer");
    expect(listSource).toContain("remotePeerId");
    expect(listSource).toContain("peer.device_id !== remotePeerId()");
    expect(entrySource).toContain("getTransfers");
  });

  test("keeps invitation controls in a modal and renders remote peers with the shared card", () => {
    expect(entrySource).toContain("<Dialog");
    expect(entrySource).toContain("<DialogContent");
    expect(entrySource).toContain("<DialogTitle");
    expect(entrySource).toContain("<Show when={visibleRemotePeer()}");
    expect(entrySource).toContain("<PeerCard");
    expect(entrySource.indexOf("<DialogContent")).toBeLessThan(
      entrySource.indexOf('t("createInternetInvitation")'),
    );
    expect(entrySource.indexOf("<Show when={visibleRemotePeer()}")).toBeLessThan(
      entrySource.indexOf("<SendPreview"),
    );
  });

  test("uses the same 80 percent window width as Settings", () => {
    // Mutation captured: restoring the peer-specific max-width makes the two feature dialogs diverge.
    const dialogClass = entrySource.match(/<DialogContent[\s\S]*?class="([^"]+)"/)?.[1];

    expect(dialogClass).toContain("w-4/5");
    expect(dialogClass).toContain("max-w-none");
  });

  test("treats a connected internet peer as a populated peer list", () => {
    expect(listSource).toContain("onConnectedChange={setRemotePeerConnected}");
    expect(listSource).toContain("peerEntries().length > 0 || remotePeerConnected()");
  });

  test("shows an immediate peer-card connection state instead of the empty list", () => {
    expect(entrySource).toContain("const connecting = () =>");
    expect(entrySource).toContain("isConnected() || connecting()");
    expect(entrySource).toContain('t("internetPeerConnecting")');
    expect(entrySource).not.toContain('status={{ state: "connecting" }}');
    expect(entrySource).toContain('current().status.state !== "invited"');
  });

  test("does not reserve an empty expanded area without selected files", () => {
    // Mutation captured: passing an always-present Show node makes PeerCard render an empty padded section.
    expect(entrySource).toContain("selectedFiles().length > 0 ? (");
    expect(entrySource).toContain(") : undefined");
    expect(entrySource).not.toContain("expandedContent={<Show");
  });

  test("shows icons and inline loading feedback on invitation actions", () => {
    // Mutation captured: reverting to disabled text-only buttons hides all progress during network work.
    expect(entrySource.match(/<CarbonDirectLink/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(entrySource).toContain("CarbonCircleDash");
    expect(entrySource).toContain('pendingAction() === "create"');
    expect(entrySource).toContain('pendingAction() === "connect"');
  });

  test("exposes named, keyboard-native create and connect controls", () => {
    expect(entrySource).toContain('type="button"');
    expect(entrySource).toContain('t("createInternetInvitation")');
    expect(entrySource).toContain('t("connectWithInvitation")');
    expect(statusSource).toContain('aria-live="polite"');
  });

  test("maps UI actions to the redacted Tauri command surface", () => {
    expect(tauriSource).toContain('invoke<InternetInviteShareView>("create_internet_invite")');
    expect(tauriSource).toContain('invoke<string>("get_internet_invitation_link"');
    expect(tauriSource).toContain('invoke<InternetInviteView>("import_internet_invite"');
    expect(tauriSource).toContain('invoke<string>("send_to_internet_session"');
    expect(tauriSource).toContain('invoke<void>("disconnect_internet_session"');
  });

  test("offers sending to both authenticated session peers after the remote session is ready", () => {
    expect(entrySource).toContain('status.state === "ready"');
    expect(entrySource).toContain("session()?.can_send");
    expect(entrySource).toContain("!current.can_send");
    expect(tauriSource).toContain("can_send: boolean");
    expect(internetRegistrySource).toContain("can_send: true");
    expect(internetCommandSource).not.toContain("internet invitation owner is receive-only");
    const [productSource] = internetCommandSource.split("\nmod tests {");
    expect(productSource?.match(/start_ready_internet_session\(/g)?.length ?? 0).toBe(3);
    expect(entrySource).toContain("pickSendItems");
    expect(entrySource).toContain("supportsFolderSelection");
    expect(entrySource).toContain("sendToInternetSession");
    expect(entrySource).toContain("<SendPreview");
    expect(entrySource).toContain("startSendTransfer");
  });

  test("keeps ready peers visible and removes them only after a terminal connection update", () => {
    // Mutation captured: rendering completed as terminal used to remove the peer after one send.
    expect(entrySource).toContain('listen<InternetInviteView>("internet:session-updated"');
    expect(entrySource).toContain("applySession(payload)");
    expect(entrySource).toContain('payload.status.state === "failed"');
    expect(entrySource).toContain('payload.status.state === "cancelled"');
    expect(entrySource).toContain('payload.status.state === "expired"');
    expect(internetRegistrySource).toContain("session.view.status = RemoteSessionStatus::Expired");
    expect(entrySource).toContain('payload.status.state === "expired" && !isConnected()');
    expect(peerCardSource).toContain('t("disconnectInternetSession")');
    expect(entrySource).toContain("pending() || session()");
    expect(entrySource).toContain("disabled={pending() || Boolean(session())}");
    expect(entrySource).toContain("setShare(null)");
    expect(entrySource).not.toContain("localStorage");
  });

  test("moves route and disconnect controls into the peer header", () => {
    // Mutation captured: restoring the expanded status row duplicates connection state below the card header.
    expect(entrySource).toContain("badge={routeLabel()}");
    expect(entrySource).toContain(
      "onDisconnect={isConnected() ? () => void disconnect() : undefined}",
    );
    expect(entrySource).not.toContain('class="ml-auto"');
  });
});

describe("ephemeral invitation sharing contract", () => {
  test("renders backend-generated QR pixels and never injects invitation markup", () => {
    expect(entrySource).toContain("qr_svg_data_url");
    expect(entrySource).toContain("<img");
    expect(entrySource).not.toContain("innerHTML");
    expect(entrySource).not.toContain("localStorage");
    expect(entrySource).not.toContain("history.");
  });

  test("shows the invitation link, protects the pairing code, and clears both", () => {
    expect(entrySource).toMatch(/remoteInvitationLabel[\s\S]*?<TextFieldInput\s+type="text"/);
    expect(entrySource).toContain("readOnly={Boolean(session())}");
    expect(entrySource).toMatch(/pairingCodeLabel[\s\S]*?<TextFieldInput\s+type="password"/);
    expect(entrySource).toContain('autocomplete="off"');
    expect(entrySource).toContain('setInvitation("")');
    expect(entrySource).toContain("manual_code");
    expect(tauriSource).toContain('invoke<InternetInviteView>("confirm_internet_pairing_code"');
    expect(entrySource).toContain('inputmode="numeric"');
  });

  test("consumes registered deep links without logging or storing their bearer value", () => {
    expect(entrySource).toContain("getCurrent");
    expect(entrySource).toContain("onOpenUrl");
    expect(entrySource).not.toContain("console.");
    expect(entrySource).not.toContain("sessionStorage");
  });

  test("renders the owner invitation link and copies that explicit field value", () => {
    expect(entrySource).toContain(
      "setInvitation(await getInternetInvitationLink(created.session_id))",
    );
    expect(entrySource).toContain("navigator.clipboard.writeText(invitation())");
    expect(entrySource).toContain('new File([blob], "dukto-invitation-qr.png"');
    expect(entrySource).toContain("navigator.canShare?.(shareData)");
    expect(entrySource).toContain('new ClipboardItem({ "image/png": blob })');
    expect(entrySource).toContain('t("shareInvitationQrCode")');
    expect(entrySource).toContain("<Toast");
    expect(entrySource).toContain("open={invitationToast() !== null && error() === null}");
    expect(entrySource).toContain("open={Boolean(error())}");
    expect(entrySource).not.toContain('<p role="alert">');
    expect(entrySource).not.toContain("error={localizedError()}");
    expect(entrySource).toContain('t("invitationLinkCopied")');
    expect(entrySource).toMatch(/variant="outline"[\s\S]*?t\("cancelInvitation"\)/);
  });
});

describe("internet Send waits for a running transfer", () => {
  test("passes a waiting reason only while the session transfers, and not for its own send", () => {
    // Mutation captured: dropping the reason makes Send look active while it sends nothing.
    expect(entrySource).toMatch(
      /disabledReason=\{\s*session\(\)\?\.status\.state === "transferring" && pendingAction\(\) !== "send"\s*\? t\("waitForCurrentTransfer"\)\s*: undefined\s*\}/,
    );
    // The local-network card passes no reason, so its Send keeps working during a transfer.
    expect(homeSource).not.toContain("disabledReason");
    expect(sendPreviewSource).toContain("disabledReason?: string");
  });

  test("shows the reason above Cancel and Send, with the secondary-text style and a live region", () => {
    expect(sendPreviewSource).toContain('id="send-waiting-reason"');
    expect(sendPreviewSource).toContain('aria-live="polite"');
    expect(sendPreviewSource).toContain(
      'aria-describedby={props.disabledReason ? "send-waiting-reason" : undefined}',
    );
    expect(sendPreviewSource).toMatch(
      /<div aria-live="polite">\s*<Show when=\{props\.disabledReason\}>[\s\S]*?text-xs leading-\[18px\] text-muted-foreground[\s\S]*?data-cancel/,
    );
    expect(sendPreviewSource).not.toContain("CarbonCircleDash");
  });

  test("disables Send for the reason, and keeps Cancel and removal available", () => {
    expect(sendPreviewSource).toContain("disabled={isDisabled()}");
    expect(sendPreviewSource).toContain('data-cancel=""');
    expect(sendPreviewSource).toContain("onClick={props.onCancel}");
    expect(sendPreviewSource).toContain("onClick={() => props.onRemoveFile?.(file.path)}");
  });

  test("moves focus to Cancel when Send becomes disabled, and never moves it back", () => {
    // Mutation captured: disabling the focused Send drops the focus to the page.
    expect(sendPreviewSource).toContain("createEffect");
    expect(sendPreviewSource).toContain("setSendFocused(true)");
    expect(sendPreviewSource).toContain('data-cancel=""');
    expect(sendPreviewSource).toContain(".focus({ preventScroll: true })");
  });

  test("uses the exact waiting texts in English, Portuguese, and Spanish", () => {
    expect(enLocale.waitForCurrentTransfer).toBe("Wait for the current transfer to finish.");
    expect(ptLocale.waitForCurrentTransfer).toBe("Espere a transferência atual terminar.");
    expect(esLocale.waitForCurrentTransfer).toBe("Espera a que termine la transferencia actual.");
  });

  test("a refused pairing code clears the local session so the person can start again", () => {
    // The native side removes the session when the code is refused, but emits no event. After an
    // earlier failure it keeps the session, and would refuse the same invitation as repeated.
    // Mutation captured: keeping the session leaves a field that can never confirm again.
    const confirm = entrySource.slice(
      entrySource.indexOf("async function confirmPairingCode"),
      entrySource.indexOf("onMount("),
    );
    expect(confirm).toContain("setError(String(reason))");
    expect(confirm).toMatch(
      /await cancelInternetInvite\(current\.session_id\)\.catch\([^\n]*\);\s*setSession\(null\)/,
    );
    expect(confirm).toContain("setShare(null)");
    expect(confirm).toContain('setPairingCode("")');
  });
});
