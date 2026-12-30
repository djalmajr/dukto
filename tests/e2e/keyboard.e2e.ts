import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";
import {
  answer,
  expectRejected,
  expectSent,
  failNextAnswer,
  pressTab,
  readDescription,
  startFakeReceive,
  test,
} from "./fixtures.ts";

/** The first button of the header. Its order follows the system. */
const firstButton = process.platform === "darwin" ? "Open destination folder" : "Settings";

/** A device on the list that nobody can reach. */
async function addPeer(tauri: TauriFixtures["tauri"], name: string) {
  const peer = {
    device_id: `order-${name}`,
    display_name: name,
    hostname: name.toLowerCase(),
    platform: "linux",
    addresses: ["192.168.0.250"],
    port: 4242,
    protocol_version: "0.2",
  };
  await tauri.evalJs(
    `window.__TAURI__.event.emit("peer:found", ${JSON.stringify(peer)}).then(() => true)`,
  );
}

test.afterEach(async ({ app, tauri }) => {
  await tauri.invoke("set_notifications", { enabled: false });
  await app.clearState();
});

test("answer-with-the-keyboard: the dialog takes the focus and keeps it until the answer", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  await pressTab(tauri);
  await expect(screen.getByRole("button", firstButton)).toBeFocused();
  const name = `${randomUUID()}.bin`;
  const content = randomBytes(300 * 1024);
  const sending = send(name, content);
  const request = screen.getByRole("dialog", "Incoming transfer");
  const reject = request.getByRole("button", "Reject");
  const accept = request.getByRole("button", "Accept");

  await expect(request).toBeFocused({ timeout: 15_000 });
  const description = await readDescription(tauri);
  expect(description).toContain("Test sender");
  expect(description).toContain("1 item · 300.0 KB");
  await pressTab(tauri);
  await expect(reject).toBeFocused();
  await pressTab(tauri);
  await expect(accept).toBeFocused();
  await pressTab(tauri);
  await expect(reject).toBeFocused();
  await pressTab(tauri, { shift: true });
  await expect(accept).toBeFocused();
  await accept.press("Escape");
  await expect(accept).toBeFocused();
  await answer(tauri, request, "Accept", "Enter");

  await expect(request).toBeHidden();
  await expectSent(sending);
  expect(readFileSync(path.join(destination, name)).equals(content)).toBe(true);
});

test("answer-with-the-keyboard: an answer that fails is announced", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const before = readdirSync(destination);
  send(`${randomUUID()}.bin`, randomBytes(300 * 1024));
  const request = screen.getByRole("dialog", "Incoming transfer");
  const accept = request.getByRole("button", "Accept");
  await expect(request).toBeFocused({ timeout: 15_000 });
  await failNextAnswer(tauri);
  await pressTab(tauri);
  await pressTab(tauri);
  await expect(accept).toBeFocused();

  await answer(tauri, request, "Accept", "Enter");

  await expect(request.getByRole("alert")).toContainText("Connection lost.");
  // The button was disabled while the answer was on its way.
  await expect(request).toBeFocused();
  expect(readdirSync(destination)).toEqual(before);
  await answer(tauri, request, "Reject", "Enter");
  await expect(request).toBeHidden();
});

test("answer-with-the-keyboard: the focus returns to the control from before the request", async ({
  app,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  await pressTab(tauri);
  const before = screen.getByRole("button", firstButton);
  await expect(before).toBeFocused();
  const sending = send(`${randomUUID()}.bin`, randomBytes(300 * 1024));
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toBeFocused({ timeout: 15_000 });

  await answer(tauri, request, "Accept", "Enter");

  await expect(request).toBeHidden();
  await expect(before).toBeFocused();
  await expectSent(sending);
});

test("answer-with-the-keyboard: Shift+Tab as the first key goes to Accept", async ({
  app,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const sending = send(`${randomUUID()}.bin`, randomBytes(300 * 1024));
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toBeFocused({ timeout: 15_000 });

  await pressTab(tauri, { shift: true });

  await expect(request.getByRole("button", "Accept")).toBeFocused();
  await answer(tauri, request, "Reject", "Enter");
  await expect(request).toBeHidden();
  await expectRejected(sending);
});

test("answer-with-the-keyboard: a request over Settings takes the focus and gives it back", async ({
  app,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const settingsButton = screen.getByRole("button", "Settings");
  await settingsButton.press("Enter");
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeFocused();
  const change = settings.getByRole("button", "Change");
  await pressTab(tauri);
  await pressTab(tauri);
  await expect(change).toBeFocused();
  const sending = send(`${randomUUID()}.bin`, randomBytes(300 * 1024));
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toBeFocused({ timeout: 15_000 });

  await pressTab(tauri);
  await expect(request.getByRole("button", "Reject")).toBeFocused();
  await answer(tauri, request, "Reject", "Enter");

  await expect(request).toBeHidden();
  await expect(change).toBeFocused();
  await expectRejected(sending);
  await settings.getByRole("button", "Close").press("Enter");
  await expect(settings).toBeHidden();
  await expect(settingsButton).toBeFocused();
});

test("answer-with-the-keyboard: each state of the transfer is announced, without the speed", async ({
  app,
  tauri,
}) => {
  await app.open();
  const transfer = await startFakeReceive(tauri);
  await transfer.progress(1_000_000);
  // A screen reader announces a change inside a live region that was already on the page.
  const announced = () =>
    tauri.evalJs(`(() => {
      window.e2eState ??= document.querySelector(".shadow-card output");
      return window.e2eState?.isConnected ? window.e2eState.innerText : null;
    })()`);
  await expect.poll(announced).toBe("↓ Receiving...");

  await transfer.fail("connection lost");

  await expect.poll(announced).toBe("↓ Failed");
});

test("answer-with-the-keyboard: the end of a receive is announced", async ({
  app,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const sending = send(`${randomUUID()}.bin`, randomBytes(300 * 1024));
  await answer(tauri, screen.getByRole("dialog", "Incoming transfer"), "Accept", "Enter");
  await expectSent(sending);

  await expect(screen.getByRole("status")).toHaveText("↓ 1 file received");
});

test("use-settings-with-the-keyboard: Tab reaches every control and Enter on Close closes the dialog", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  const settingsButton = screen.getByRole("button", "Settings");
  await pressTab(tauri);
  if (process.platform === "darwin") {
    await pressTab(tauri);
    await pressTab(tauri);
  }
  await expect(settingsButton).toBeFocused();
  await settingsButton.press("Enter");
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeFocused();

  for (const control of [
    settings.getByRole("textbox").first(),
    settings.getByRole("button", "Change"),
    settings.getByRole("tab", "system"),
    settings.getByRole("tab", "English"),
    settings.getByRole("switch", "Notifications"),
    settings.getByRole("switch", "Keep receiving when the window is closed"),
    settings.getByRole("switch", "Share usage information"),
    settings.getByRole("button", "Check for updates"),
    settings.getByRole("button", "Privacy"),
    settings.getByRole("button", "Close"),
  ]) {
    await pressTab(tauri);
    await expect(control).toBeFocused();
  }
  await settings.getByRole("button", "Close").press("Enter");

  await expect(settings).toBeHidden();
});

test("use-settings-with-the-keyboard: fields and groups are named after their labels, and closing returns the focus", async ({
  app,
  destination,
  screen,
  tauri,
}) => {
  await app.open();
  const { display_name } = (await tauri.invoke("get_device_info")) as { display_name: string };
  const settingsButton = screen.getByRole("button", "Settings");
  await settingsButton.press("Enter");
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeFocused();

  await expect(settings.getByRole("textbox", "User name")).toHaveValue(display_name);
  await expect(settings.getByRole("textbox", "Save files to")).toHaveValue(destination);
  await expect(settings.getByRole("tablist", "Appearance").getByRole("tab")).toHaveCount(3);
  await expect(settings.getByRole("tablist", "Language").getByRole("tab")).toHaveCount(3);
  await settings.getByRole("button", "Close").press("Enter");

  await expect(settings).toBeHidden();
  await expect(settingsButton).toBeFocused();
});

test("use-settings-with-the-keyboard: a click that does not focus the button still gets the focus back", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  // WebKit does not focus a button on a real click, but a tap of the engine does.
  await tauri.evalJs(`(() => {
    document.querySelector("header button[aria-label=Settings]").click();
    return true;
  })()`);
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeFocused();

  await settings.getByRole("button", "Close").tap();

  await expect(settings).toBeHidden();
  await expect(screen.getByRole("button", "Settings")).toBeFocused();
});

test("use-settings-with-the-keyboard: arrows and Space change options without losing the focus", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  for (let i = 0; i < 3; i++) await pressTab(tauri);
  await screen.getByRole("button", "Settings").press("Enter");
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeFocused();
  for (let i = 0; i < 3; i++) await pressTab(tauri);
  const system = settings.getByRole("tab", "system");
  await expect(system).toBeFocused();
  await system.press("ArrowLeft");
  const dark = settings.getByRole("tab", "dark");
  await expect(dark).toBeFocused();
  await expect(dark).toBeSelected();
  expect(await tauri.evalJs("document.documentElement.dataset.kbTheme")).toBe("dark");

  await pressTab(tauri);
  await pressTab(tauri);
  const notifications = settings.getByRole("switch", "Notifications");
  await expect(notifications).toBeFocused();
  await notifications.press("Space");
  await expect(notifications).toBeChecked();
  await expect(notifications).toBeFocused();
  expect(await tauri.invoke("get_settings")).toMatchObject({ notifications: true });
});

test("use-settings-with-the-keyboard: Escape closes the dialog and returns the focus", async ({
  app,
  screen,
}) => {
  await app.open();
  const open = screen.getByRole("button", "Settings");
  await open.press("Enter");
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeVisible();

  await settings.getByRole("textbox").first().press("Escape");

  await expect(settings).toBeHidden();
  await expect(open).toBeFocused();
});

test("use-settings-with-the-keyboard: the message for an empty name is announced", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  for (let i = 0; i < 3; i++) await pressTab(tauri);
  await screen.getByRole("button", "Settings").press("Enter");
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeFocused();
  await pressTab(tauri);
  const name = settings.getByRole("textbox").first();
  await expect(name).toBeFocused();
  await name.press("ControlOrMeta+a");
  await name.press("Backspace");
  await name.press("Enter");
  await expect(settings.getByText("Enter a user name.")).toBeVisible();
  // The engine does not read the role of an output element, which is a live region.
  const announced = await tauri.evalJs(
    "document.querySelector('[role=dialog] output')?.textContent",
  );
  expect(announced).toBe("Enter a user name.");
  await expect(name).toBeFocused();
});

test("send-with-the-keyboard: the focus stays in the card when the used button leaves it", async ({
  app,
  receiver,
  screen,
}) => {
  await app.open();
  await receiver.offer(["notes.txt", "photo.jpg"]);
  const actions = screen.getByRole("button", "Actions for Test receiver (test)");
  const addFiles = async () => {
    await actions.press("Enter");
    await screen.getByRole("menuitem", "Add files").press("Enter");
    await expect(screen.getByRole("button", "Remove photo.jpg")).toBeVisible();
    await expect(actions).toBeFocused();
  };

  await addFiles();
  await screen.getByRole("button", "Remove notes.txt").press("Enter");
  await expect(screen.getByRole("button", "Remove photo.jpg")).toBeFocused();
  await screen.getByRole("button", "Remove photo.jpg").press("Enter");
  await expect(actions).toBeFocused();

  await addFiles();
  await screen.getByRole("button", "Cancel").press("Enter");
  await expect(actions).toBeFocused();

  await addFiles();
  await screen.getByRole("button", "Send").press("Enter");
  await expect(screen.getByRole("status")).toHaveText("↑ 2 files sent", { timeout: 15_000 });
  await expect(actions).toBeFocused();
  await screen.getByRole("button", "Dismiss").press("Enter");
  await expect(actions).toBeFocused();
});

test("send-files-from-menu: the action of a screen reader opens the card menu and chooses an item", async ({
  app,
  receiver,
  screen,
  tauri,
}) => {
  await app.open();
  await receiver.offer(["notes.txt"]);
  const actions = screen.getByRole("button", "Actions for Test receiver (test)");
  await expect(actions).toBeVisible();
  const addFiles = screen.getByRole("menuitem", "Add files");
  // VoiceOver and Orca send a click with no pointer event before it.
  const act = (selector: string) =>
    tauri.evalJs(`document.querySelector(${JSON.stringify(selector)}).click()`);

  await act(".peer-actions-trigger");
  await expect(addFiles).toBeVisible();
  await addFiles.press("Escape");
  await expect(addFiles).toBeHidden();

  // Again after a mouse, and when the click comes with a pointer: the menu does not close at once.
  const expanded = await tauri.evalJs(`(() => {
    const trigger = document.querySelector(".peer-actions-trigger");
    trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    trigger.click();
    return trigger.getAttribute("aria-expanded");
  })()`);
  expect(expanded).toBe("true");
  await expect(addFiles).toBeVisible();
  await addFiles.press("Escape");
  await expect(addFiles).toBeHidden();

  await act(".peer-actions-trigger");
  await expect(addFiles).toBeVisible();
  await act("[role=menuitem]");
  await expect(addFiles).toBeHidden();
  await expect(screen.getByRole("button", "Remove notes.txt")).toBeVisible();
  await expect(actions).toBeFocused();
});

test("send-with-the-keyboard: each device announces only its own chosen files", async ({
  app,
  receiver,
  screen,
  tauri,
}) => {
  await app.open();
  await receiver.offer(["notes.txt", "photo.jpg"]);
  await addPeer(tauri, "Beta");
  const announced = () =>
    tauri.evalJs(
      `[...document.querySelectorAll("[data-order-id]")].map((card) => card.dataset.orderId + "=" + card.querySelector("[aria-live]").textContent.trim()).join()`,
    );
  const addFiles = async (device: string) => {
    await screen.getByRole("button", `Actions for ${device}`).press("Enter");
    await screen.getByRole("menuitem", "Add files").press("Enter");
  };
  await expect.poll(announced).toBe("test-receiver=,order-Beta=");
  await addFiles("Beta (beta)");
  await expect.poll(announced).toBe("test-receiver=,order-Beta=2 items · 8 B");
  await addFiles("Test receiver (test)");
  await expect.poll(announced).toBe("test-receiver=2 items · 8 B,order-Beta=2 items · 8 B");
  // The first card changes, and the text of the other one stays.
  await screen.getByRole("button", "Remove notes.txt").first().press("Enter");
  await expect.poll(announced).toBe("test-receiver=1 item · 4 B,order-Beta=2 items · 8 B");
  await screen.getByRole("button", "Cancel").first().press("Enter");
  await expect.poll(announced).toBe("test-receiver=,order-Beta=2 items · 8 B");
});

test("reorder-with-the-keyboard: each move keeps the focus and says the new position", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  for (const name of ["Alpha", "Beta", "Gamma"]) await addPeer(tauri, name);
  const order = () =>
    tauri.evalJs(
      `[...document.querySelectorAll("[data-order-id]")].map((e) => e.dataset.orderId).join()`,
    );
  const announced = () =>
    tauri.evalJs(
      `[...document.querySelectorAll("[aria-live]")].map((e) => e.textContent.trim()).join("")`,
    );
  await expect.poll(order).toBe("order-Alpha,order-Beta,order-Gamma");
  const header = screen.getByRole("group", "Reorder Alpha@alpha");

  await header.press("ArrowDown");
  await expect.poll(announced).toBe("Alpha@alpha moved to position 2 of 3");
  expect(await order()).toBe("order-Beta,order-Alpha,order-Gamma");
  await expect(header).toBeFocused();

  await header.press("ArrowDown");
  await expect.poll(announced).toBe("Alpha@alpha moved to position 3 of 3");
  expect(await order()).toBe("order-Beta,order-Gamma,order-Alpha");
  await expect(header).toBeFocused();

  await screen.getByRole("button", "Settings").press("Enter");
  await screen.getByRole("tab", "Português").tap();
  await expect.poll(announced).toBe("Alpha@alpha movido para a posição 3 de 3");

  await tauri.evalJs(
    `window.__TAURI__.event.emit("peer:removed", "order-Gamma._dukto").then(() => true)`,
  );
  await expect.poll(announced).toBe("");
});
