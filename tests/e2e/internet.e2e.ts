import { type Screen, expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";
import { pressTab, test } from "./fixtures.ts";

type Tauri = TauriFixtures["tauri"];

const link = "dukto://connect#v1.test";
const peer = {
  device_id: "internet-peer",
  display_name: "Far device",
  hostname: "far",
  platform: "linux",
};
const session = (state: string) => ({
  can_send: true,
  session_id: "session",
  peer_id: "endpoint",
  peer,
  expires_at_unix: 4_000_000_000,
  status: { state, route: "direct" },
});

/** Answers the internet commands in the page, so no invitation reaches a real service. */
async function standIn(tauri: Tauri) {
  await tauri.evalJs(`(() => {
    const send = window.fetch;
    window.e2eAnswers = { disconnect_internet_session: { value: null } };
    window.e2eCopied = [];
    navigator.clipboard.writeText = async (text) => void window.e2eCopied.push(text);
    window.fetch = (input, init) => {
      const command = String(input.url ?? input).split("/").pop();
      const answer = window.e2eAnswers[command];
      if (!answer) {
        if (command.includes("_internet_")) throw new Error("no answer for " + command);
        return send(input, init);
      }
      const headers = answer.error
        ? { "Content-Type": "text/plain", "Tauri-Response": "error" }
        : { "Content-Type": "application/json", "Tauri-Response": "ok" };
      return Promise.resolve(new Response(answer.error ?? JSON.stringify(answer.value), { headers }));
    };
    return true;
  })()`);
}

async function answerWith(
  tauri: Tauri,
  command: string,
  answer: { value?: unknown; error?: string },
) {
  await tauri.evalJs(
    `(() => { window.e2eAnswers[${JSON.stringify(command)}] = ${JSON.stringify(answer)}; return true; })()`,
  );
}

const dialogOf = (screen: Screen) => screen.getByRole("dialog", "Transfer over the internet");

async function openDialog(screen: Screen) {
  // With the keyboard, because the app ignores a press right after a dialog or a menu closes.
  await screen.getByRole("button", "Add device over the internet").press("Enter");
  await expect(dialogOf(screen)).toBeVisible();
}

async function join(screen: Screen) {
  const dialog = dialogOf(screen);
  await dialog.getByRole("textbox").fill(link);
  await dialog.getByRole("button", "Connect").tap();
}

async function connect(tauri: Tauri, screen: Screen) {
  await standIn(tauri);
  await answerWith(tauri, "import_internet_invite", { value: session("ready") });
  await openDialog(screen);
  await join(screen);
  await expect(dialogOf(screen)).toBeHidden();
  await expect(card(screen)).toBeVisible();
}

const card = (screen: Screen) => screen.getByRole("button", "Actions for Far device (far)");
const update = (tauri: Tauri, state: string) =>
  tauri.emit("internet:session-updated", session(state));

/** A file that the other device sent, so the card has a transfer. */
async function receiveFile(tauri: Tauri, screen: Screen) {
  const transfer_id = `internet-${Date.now()}`;
  await tauri.emit("transfer:incoming", {
    transfer_id,
    sender_device_id: peer.device_id,
    sender: peer,
    item_count: 1,
    total_size: 100,
  });
  await tauri.emit("transfer:accepted", transfer_id);
  await tauri.emit("transfer:complete", { transfer_id, items_received: 1, bytes_received: 100 });
  await expect(screen.getByText("↓ Received")).toBeVisible();
}

/** Whether a screen reader gets the message: it is in a live region that no dialog hides. */
function announced(tauri: Tauri, text: string) {
  return tauri.evalJs(`(() => {
    const found = [...document.querySelectorAll("[aria-live=polite] *")].find(
      (element) => element.textContent === ${JSON.stringify(text)},
    );
    return Boolean(found) && !found.closest("[aria-hidden=true], [inert]");
  })()`);
}

const focused = (tauri: Tauri) => tauri.evalJs("document.activeElement?.tagName");

test.beforeEach(async ({ app }) => {
  await app.open();
});

// A fresh page has no cards, and the real commands answer again.
test.afterEach(async ({ app, tauri }) => {
  await tauri.resize(600, 600);
  await app.clearState();
});

test("invite-by-link-or-qr: the QR code keeps the size of its modules in every window", async ({
  screen,
  tauri,
}) => {
  await standIn(tauri);
  // As large as the code of a device with many addresses.
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="226" height="226"><rect width="226" height="226" fill="#fff"/></svg>';
  const created = {
    ...session("invited"),
    peer: null,
    manual_code: "12345678",
    qr_svg_data_url: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
  };
  await answerWith(tauri, "create_internet_invite", { value: created });
  await answerWith(tauri, "get_internet_invitation_link", { value: link });
  await openDialog(screen);
  await screen.getByRole("button", "Create invite").tap();
  await expect(screen.getByRole("button", "Copy link")).toBeVisible();

  const layout = () =>
    tauri.evalJs(`(() => {
      const dialog = document.querySelector("[role=dialog]");
      const image = dialog.querySelector("img").getBoundingClientRect();
      const code = dialog.querySelector("output");
      const box = code.getBoundingClientRect();
      const panel = image && code.parentElement.parentElement.getBoundingClientRect();
      return {
        image: [image.width, image.height],
        codeFits: code.scrollWidth <= code.clientWidth + 1 && box.right <= panel.right,
        overlaps: box.left < image.right && box.top < image.bottom,
        scrolls: dialog.scrollHeight > dialog.clientHeight || dialog.scrollWidth > dialog.clientWidth,
      };
    })()`);
  const fits = { image: [226, 226], codeFits: true, overlaps: false, scrolls: false };
  await expect.poll(layout).toEqual(fits);
  await tauri.resize(480, 600);
  await expect.poll(layout).toEqual(fits);
});

test("invite-by-link-or-qr: a screen reader gets the messages while the dialog is open", async ({
  screen,
  tauri,
}) => {
  await standIn(tauri);
  await openDialog(screen);
  await answerWith(tauri, "import_internet_invite", { error: "rendezvous request failed" });
  await join(screen);
  const failure = "Could not complete the operation. Try again.";
  await expect(screen.getByText(failure)).toBeVisible();
  expect(await announced(tauri, failure)).toBe(true);

  await answerWith(tauri, "create_internet_invite", {
    value: {
      ...session("invited"),
      peer: null,
      manual_code: "12345678",
      qr_svg_data_url: "data:,",
    },
  });
  await answerWith(tauri, "get_internet_invitation_link", { value: link });
  await screen.getByRole("button", "Create invite").tap();
  await screen.getByRole("button", "Copy link").tap();
  await expect(screen.getByText("Invitation link copied")).toBeVisible();
  expect(await announced(tauri, "Invitation link copied")).toBe(true);
  expect(await tauri.evalJs("window.e2eCopied")).toEqual([link]);
  await expect(dialogOf(screen)).toBeVisible();
});

test("transfer-and-disconnect: nothing can be added while a transfer runs", async ({
  screen,
  tauri,
}) => {
  await connect(tauri, screen);
  const disabled = async () => {
    await card(screen).press("Enter");
    await expect(screen.getByRole("menuitem", "Disconnect")).toBeVisible();
    const items = await tauri.evalJs(`Object.fromEntries(
      [...document.querySelectorAll("[role=menuitem]")].map((item) =>
        [item.innerText.trim(), item.getAttribute("aria-disabled") === "true"]))`);
    await tauri.press("Escape");
    await expect(screen.getByRole("menuitem", "Disconnect")).toBeHidden();
    return items;
  };

  expect(await disabled()).toEqual({ "Add files": false, "Add folders": false, Disconnect: false });
  await update(tauri, "transferring");
  expect(await disabled()).toEqual({ "Add files": true, "Add folders": true, Disconnect: false });
  await update(tauri, "ready");
  expect(await disabled()).toEqual({ "Add files": false, "Add folders": false, Disconnect: false });
});

test("transfer-and-disconnect: Disconnect removes a card that has transfers", async ({
  screen,
  tauri,
}) => {
  await connect(tauri, screen);
  await receiveFile(tauri, screen);

  await card(screen).press("Enter");
  await screen.getByRole("menuitem", "Disconnect").press("Enter");

  await expect(card(screen)).toBeHidden();
  await expect(screen.getByText("No devices found")).toBeVisible();
  await expect.poll(() => focused(tauri)).toBe("MAIN");
});

test("transfer-and-disconnect: the card leaves when the other person disconnects", async ({
  screen,
  tauri,
}) => {
  await connect(tauri, screen);
  await receiveFile(tauri, screen);
  await screen.getByRole("button", "Dismiss").focus();

  await update(tauri, "disconnected");

  const message = "The other device disconnected.";
  await expect(screen.getByText(message)).toBeVisible();
  await expect(screen.getByText("Connection lost.")).toBeHidden();
  await expect(screen.getByText("No devices found")).toBeVisible();
  expect(await announced(tauri, message)).toBe(true);
  await expect.poll(() => focused(tauri)).toBe("MAIN");
  // A passing notice: it leaves by itself, with nothing pressed.
  await expect(screen.getByText(message)).toBeHidden({ timeout: 8_000 });
});

test("transfer-and-disconnect: an earlier error does not cover the disconnection notice", async ({
  screen,
  tauri,
}) => {
  await connect(tauri, screen);
  await answerWith(tauri, "disconnect_internet_session", { error: "session is busy" });
  await card(screen).press("Enter");
  await screen.getByRole("menuitem", "Disconnect").press("Enter");
  const failure = screen.getByText("Could not complete the operation. Try again.");
  await expect(failure).toBeVisible();

  await update(tauri, "disconnected");

  await expect(screen.getByText("The other device disconnected.")).toBeVisible();
  await expect(failure).toBeHidden();

  // A new error, while the notice is still there, replaces it.
  await answerWith(tauri, "create_internet_invite", { error: "rendezvous request failed" });
  await openDialog(screen);
  await screen.getByRole("button", "Create invite").press("Enter");
  await expect(failure).toBeVisible();
  expect(
    await tauri.evalJs("document.querySelectorAll('[data-live-announcer] output').length"),
  ).toBe(1);
});

test("open-the-received-files: a message appears just below the title bar, with or without a dialog", async ({
  screen,
  tauri,
}) => {
  const gap = () =>
    tauri.evalJs(`(() => {
      const shown = document.querySelector("[data-live-announcer] output");
      if (!shown) return null;
      const header = document.querySelector("header").getBoundingClientRect();
      return shown.getBoundingClientRect().top - header.bottom;
    })()`);
  await connect(tauri, screen);
  await update(tauri, "disconnected");
  await expect.poll(gap).toBe(12);

  await answerWith(tauri, "create_internet_invite", { error: "rendezvous request failed" });
  await openDialog(screen);
  await screen.getByRole("button", "Create invite").press("Enter");
  await expect(screen.getByText("Could not complete the operation. Try again.")).toBeVisible();
  expect(await gap()).toBe(12);
});

test("transfer-and-disconnect: the dialog offers an invitation when the other person disconnects", async ({
  screen,
  tauri,
}) => {
  await connect(tauri, screen);
  await openDialog(screen);
  await expect(
    dialogOf(screen).getByText("A device is already connected", { exact: false }),
  ).toBeVisible();

  await update(tauri, "disconnected");

  await expect(screen.getByRole("button", "Create invite")).toBeVisible();
  expect(await announced(tauri, "The other device disconnected.")).toBe(true);
  await pressTab(tauri);
  expect(await tauri.evalJs("Boolean(document.activeElement.closest('[role=dialog]'))")).toBe(true);
});

test("lose-the-internet-connection: the card with a transfer stays and the message says why", async ({
  screen,
  tauri,
}) => {
  await connect(tauri, screen);
  await receiveFile(tauri, screen);

  await update(tauri, "failed");

  await expect(screen.getByText("Connection lost.")).toBeVisible();
  await expect(screen.getByText("↓ Received")).toBeVisible();
  await expect(card(screen)).toBeDisabled();
});

test("collapse-a-device: the internet card opens for new files and stays collapsed without its connection", async ({
  screen,
  tauri,
}) => {
  await connect(tauri, screen);
  await receiveFile(tauri, screen);
  const toggle = screen.getByRole("button", "Transfers with Far device (far)");
  const dismiss = screen.getByRole("button", "Dismiss: Received");
  await toggle.press("Enter");
  await expect(screen.getByRole("button", "Dismiss")).toBeHidden();

  const file = { name: "notes.txt", path: "/chosen/notes.txt", size: 4, is_dir: false };
  await answerWith(tauri, encodeURIComponent("plugin:dialog|open"), { value: [file.path] });
  await answerWith(tauri, "resolve_file_metadata", { value: [file] });
  await card(screen).press("Enter");
  await screen.getByRole("menuitem", "Add files").press("Enter");
  await expect(screen.getByRole("button", "Send")).toBeVisible();
  // The chosen files have a Cancel, so the transfer gives its name.
  await expect(dismiss).toBeVisible();

  await toggle.press("Enter");
  await expect(dismiss).toBeHidden();
  await update(tauri, "failed");
  await expect(card(screen)).toBeDisabled();
  await expect(screen.getByText("↓ Received")).toBeVisible();
  await expect(dismiss).toBeHidden();
  await expect(screen.getByRole("button", "Dismiss")).toBeHidden();
});

test("join-by-link: a spent invitation leaves the field, and a network error keeps it", async ({
  screen,
  tauri,
}) => {
  await standIn(tauri);
  await openDialog(screen);
  const field = dialogOf(screen).getByRole("textbox");
  await answerWith(tauri, "import_internet_invite", { error: "rendezvous request failed" });
  await join(screen);
  await expect(screen.getByText("Could not complete the operation. Try again.")).toBeVisible();
  await expect(field).toHaveValue(link);

  await answerWith(tauri, "import_internet_invite", {
    error: "internet invitation can no longer be used",
  });
  await dialogOf(screen).getByRole("button", "Connect").tap();
  await expect(
    screen.getByText("This invitation no longer works. Ask for a new one."),
  ).toBeVisible();
  await expect(field).toHaveValue("");
});

async function chooseFile(tauri: Tauri, screen: Screen, name = "notes.txt") {
  const file = { name, path: `/chosen/${name}`, size: 4, is_dir: false };
  await answerWith(tauri, encodeURIComponent("plugin:dialog|open"), { value: [file.path] });
  await answerWith(tauri, "resolve_file_metadata", { value: [file] });
  await card(screen).press("Enter");
  await screen.getByRole("menuitem", "Add files").press("Enter");
  await expect(screen.getByRole("button", "Send")).toBeVisible();
}

const waitingReason = "Wait for the current transfer to finish.";

/** The Send button points at the reason, and the reason is a live region. */
function reasonIsAnnounced(tauri: Tauri) {
  return tauri.evalJs(`(() => {
    const send = document.querySelector("[data-send]");
    const reason = document.getElementById(send?.getAttribute("aria-describedby") ?? "");
    return Boolean(reason) && Boolean(reason.closest("[aria-live=polite]")) &&
      reason.textContent === ${JSON.stringify(waitingReason)};
  })()`);
}

test("transfer-and-disconnect: Send waits while a transfer runs, and sends once when it ends", async ({
  screen,
  tauri,
}) => {
  await connect(tauri, screen);
  await chooseFile(tauri, screen);

  await screen.getByRole("button", "Send").focus();
  await update(tauri, "transferring");

  const send = screen.getByRole("button", "Send");
  await expect(send).toBeDisabled();
  await expect(screen.getByText(waitingReason)).toBeVisible();
  expect(await reasonIsAnnounced(tauri)).toBe(true);
  // The focus does not drop to the page when Send becomes disabled.
  await expect.poll(() => tauri.evalJs("document.activeElement?.textContent")).toBe("Cancel");
  await expect(screen.getByRole("button", "Cancel")).toBeEnabled();

  // Removing a file keeps working while the transfer runs. By keyboard, because a tap
  // that starts soon after the menu closes does nothing.
  await screen.getByRole("button", "Remove notes.txt").press("Enter");
  await expect(send).toBeHidden();

  // The end of the transfer makes Send active again, with no action of the person.
  await update(tauri, "ready");
  await chooseFile(tauri, screen);
  await expect(send).toBeEnabled();
  await expect(screen.getByText(waitingReason)).toBeHidden();

  // The native side says "transferring" before it answers. A second Enter then sends nothing twice,
  // and does not press Cancel.
  await answerWith(tauri, "send_to_internet_session", { value: "transfer-1" });
  await tauri.evalJs(`(() => {
    const previous = window.fetch;
    window.e2eCalls = [];
    const answer = new Promise((resolve) => (window.e2eAnswerSend = resolve));
    window.fetch = async (input, init) => {
      const command = String(input.url ?? input).split("/").pop();
      window.e2eCalls.push(command);
      if (command === "send_to_internet_session") await answer;
      return previous(input, init);
    };
    return true;
  })()`);
  await send.press("Enter");
  await expect
    .poll(() => tauri.evalJs(`window.e2eCalls.includes("send_to_internet_session")`))
    .toBe(true);
  await update(tauri, "transferring");
  await expect(card(screen)).toBeVisible();
  await expect.poll(() => tauri.evalJs("document.activeElement?.textContent")).toBe("Send");
  await tauri.evalJs("document.activeElement.click()");
  await expect(screen.getByText(waitingReason)).toBeHidden();
  await tauri.evalJs("window.e2eAnswerSend()");
  await expect(send).toBeHidden();
  const calls = (await tauri.evalJs("window.e2eCalls")) as string[];
  expect(calls.filter((command) => command === "send_to_internet_session")).toHaveLength(1);
  expect(calls).not.toContain("release_selected_files");
});

test("transfer-and-disconnect: Send waits while a transfer is received", async ({
  screen,
  tauri,
}) => {
  await connect(tauri, screen);
  await chooseFile(tauri, screen);
  await receiveFile(tauri, screen);

  await update(tauri, "transferring");
  const send = screen.getByRole("button", "Send");
  await expect(send).toBeDisabled();
  await expect(screen.getByText(waitingReason)).toBeVisible();
  expect(await reasonIsAnnounced(tauri)).toBe(true);

  await update(tauri, "ready");
  await expect(send).toBeEnabled();
  await expect(screen.getByText(waitingReason)).toBeHidden();
});

test("confirm-a-pairing-code: a refused code leaves the person able to start again", async ({
  screen,
  tauri,
}) => {
  await standIn(tauri);
  await answerWith(tauri, "import_internet_invite", {
    value: { ...session("invited"), peer: null },
  });
  await openDialog(screen);
  await join(screen);
  const dialog = dialogOf(screen);
  await expect(dialog.getByLabel("One-time pairing code")).toBeVisible();

  await answerWith(tauri, "confirm_internet_pairing_code", {
    error: "internet session authentication failed",
  });
  await dialog.getByLabel("One-time pairing code").fill("12345678");
  await dialog.getByRole("button", "Confirm code").tap();
  await expect(screen.getByText("Could not complete the operation. Try again.")).toBeVisible();

  // The page ends the session on both sides and offers the invitation again.
  await expect(dialog.getByRole("button", "Create invite")).toBeVisible();
  await expect(dialog.getByLabel("One-time pairing code")).toBeHidden();
  await expect(dialog.getByRole("textbox")).toHaveValue(link);

  // Starting again from the same invitation reaches the code, and the right code connects.
  await dialog.getByRole("button", "Connect").tap();
  await expect(dialog.getByLabel("One-time pairing code")).toBeVisible();
  await answerWith(tauri, "confirm_internet_pairing_code", { value: session("ready") });
  await dialog.getByLabel("One-time pairing code").fill("12345678");
  await dialog.getByRole("button", "Confirm code").tap();
  await expect(dialog).toBeHidden();
  await expect(card(screen)).toBeVisible();
});
