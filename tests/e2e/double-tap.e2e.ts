import { randomBytes, randomUUID } from "node:crypto";
import { expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";
import { expectSent, pressTab, test, waitToAnswer } from "./fixtures.ts";

type Tauri = TauriFixtures["tauri"];

interface Point {
  x: number;
  y: number;
}

/**
 * Prepares the page for taps that follow each other faster than the engine can send them, in the
 * layout of a phone, where one control lies over another. Nothing opens a browser or a file dialog:
 * the page writes down that it was asked to.
 */
async function preparePage(tauri: Tauri) {
  await tauri.evalJs(`(() => {
    document.documentElement.setAttribute("data-touch", "");
    // The browser knows no pointer of an event that the page creates.
    HTMLElement.prototype.setPointerCapture = () => {};
    const e2e = { opened: [], second: null };
    window.e2e = e2e;
    const send = window.fetch;
    window.fetch = (input, init) => {
      const command = decodeURIComponent(String(input.url ?? input));
      const name = ["plugin:shell|open", "plugin:dialog|open"].find((n) => command.includes(n));
      if (!name) return send(input, init);
      e2e.opened.push(name);
      const headers = { "Content-Type": "application/json", "Tauri-Response": "ok" };
      return Promise.resolve(new Response("null", { headers }));
    };
    const at = ({ x, y }) => document.elementFromPoint(x, y);
    const fire = (Type, type, point, init) =>
      at(point).dispatchEvent(new Type(type, {
        bubbles: true, cancelable: true, composed: true, view: window, isPrimary: true,
        clientX: point.x, clientY: point.y, pointerId: 7, pointerType: "touch", ...init,
      }));
    e2e.down = (point) => fire(PointerEvent, "pointerdown", point);
    e2e.move = (point) => fire(PointerEvent, "pointermove", point);
    // With a finger, the events of the mouse come after the release.
    e2e.up = (point, { click = true } = {}) => {
      fire(PointerEvent, "pointerup", point);
      if (!click) return;
      fire(MouseEvent, "mousedown", point, { detail: 1 });
      fire(MouseEvent, "mouseup", point, { detail: 1 });
      fire(PointerEvent, "click", point, { detail: 1 });
    };
    e2e.tap = (point) => { e2e.down(point); e2e.up(point); };
    e2e.nameAt = (point) => {
      const control = at(point)?.closest("button, [role=menuitem]");
      return control?.getAttribute("aria-label") ?? control?.innerText.trim() ?? null;
    };
    /** Runs \`next\` as soon as the layer has left the page. */
    e2e.whenGone = (layer, next) => {
      const observer = new MutationObserver(() => check());
      const check = () => {
        if (layer.isConnected) return false;
        observer.disconnect();
        next();
        return true;
      };
      if (!check()) observer.observe(document, { childList: true, subtree: true });
    };
    /** Taps twice at one point. The second tap comes as soon as the first has closed the layer. */
    e2e.doubleTap = (point) => {
      const layer = at(point).closest("[role=dialog], [role=menu]");
      e2e.whenGone(layer, () => {
        e2e.second = e2e.nameAt(point);
        e2e.tap(point);
      });
      e2e.tap(point);
    };
    /** The middle of the area that the two controls share, or nothing. */
    e2e.shared = (one, other) => {
      const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()];
      const [left, right] = [Math.max(a.left, b.left), Math.min(a.right, b.right)];
      const [top, bottom] = [Math.max(a.top, b.top), Math.min(a.bottom, b.bottom)];
      return right > left && bottom > top
        ? { x: (left + right) / 2, y: (top + bottom) / 2 }
        : null;
    };
    e2e.button = (scope, name) =>
      [...document.querySelector(scope).querySelectorAll("button")].find(
        (button) => (button.getAttribute("aria-label") ?? button.innerText.trim()) === name,
      );
    return true;
  })()`);
}

const opened = (tauri: Tauri) => tauri.evalJs("window.e2e.opened");
const secondTap = (tauri: Tauri) => tauri.evalJs("window.e2e.second");

/** Runs an expression that gives a point, which must exist: the two controls lie over each other. */
async function pointOf(tauri: Tauri, expression: string): Promise<Point> {
  // A sheet that is still rising is not where it will be.
  await tauri.evalJs(
    "Promise.all(document.getAnimations().map((animation) => animation.finished)).then(() => true)",
  );
  const point = (await tauri.evalJs(expression)) as Point | null;
  expect(point).not.toBeNull();
  return point as Point;
}

/** Waits longer than a double tap takes, by the clock of the page. */
async function waitForNextTap(tauri: Tauri) {
  const now = async () => Number(await tauri.evalJs("performance.now()"));
  const from = await now();
  await expect.poll(async () => (await now()) - from).toBeGreaterThan(300);
}

/** Fills the list with devices that nobody can reach. */
async function addPeers(tauri: Tauri, count: number) {
  for (let index = 1; index <= count; index++) {
    const peer = {
      device_id: `double-tap-${index}`,
      display_name: `Device ${index}`,
      hostname: `device-${index}`,
      platform: "linux",
      addresses: [`192.168.0.${200 + index}`],
      port: 4242,
      protocol_version: "0.2",
    };
    await tauri.evalJs(
      `window.__TAURI__.event.emit("peer:found", ${JSON.stringify(peer)}).then(() => true)`,
    );
  }
}

/** Shows a request that only the page knows. Returns how the program closes it. */
async function showFakeRequest(tauri: Tauri) {
  const id = `double-tap-${randomUUID()}`;
  const emit = (event: string, payload: unknown) =>
    `window.__TAURI__.event.emit(${JSON.stringify(event)}, ${JSON.stringify(payload)}).then(() => true)`;
  await tauri.evalJs(
    emit("transfer:incoming", {
      transfer_id: id,
      sender_device_id: id,
      sender: { device_id: id, display_name: "Fake sender", hostname: "", platform: "linux" },
      item_count: 1,
      total_size: 10_000_000,
    }),
  );
  return { expire: () => tauri.evalJs(emit("transfer:rejected", id)) };
}

/** Where Accept lies over Privacy, with Settings scrolled to its end. */
const overPrivacy = `(() => {
  const buttons = [...document.querySelectorAll("[role=dialog] button")];
  const [accept, privacy] = ["Accept", "Privacy"].map((name) =>
    buttons.find((button) => button.innerText.trim() === name),
  );
  const settings = privacy.closest("[role=dialog]");
  settings.scrollTop = settings.scrollHeight;
  return window.e2e.shared(accept, privacy);
})()`;

test.afterEach(async ({ app }) => {
  await app.clearState();
});

test("accept-a-transfer: the second half of a double tap on Accept does not press what was behind the dialog", async ({
  app,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  await preparePage(tauri);
  await screen.getByRole("button", "Settings").tap();
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeVisible();
  const sending = send(`${randomUUID()}.bin`, randomBytes(1024));
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toBeVisible({ timeout: 15_000 });
  await waitToAnswer(tauri);

  const point = await pointOf(tauri, overPrivacy);
  await tauri.evalJs(`(window.e2e.doubleTap(${JSON.stringify(point)}), true)`);

  await expect.poll(() => secondTap(tauri)).toBe("Privacy");
  await expect(request).toBeHidden();
  await expectSent(sending);
  expect(await opened(tauri)).toEqual([]);
  await expect(settings).toBeVisible();

  await waitForNextTap(tauri);
  await tauri.evalJs(`(window.e2e.tap(${JSON.stringify(point)}), true)`);
  await expect.poll(() => opened(tauri)).toEqual(["plugin:shell|open"]);
});

test("let-a-request-expire: a tap on its way when the request leaves does not press what was behind it", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await preparePage(tauri);
  await screen.getByRole("button", "Settings").tap();
  await expect(screen.getByRole("dialog", "Settings")).toBeVisible();
  const request = screen.getByRole("dialog", "Incoming transfer");

  // The finger is already down.
  const first = await showFakeRequest(tauri);
  await expect(request).toBeVisible();
  const point = await pointOf(tauri, overPrivacy);
  const at = JSON.stringify(point);
  await tauri.evalJs(`(window.e2e.down(${at}), true)`);
  await first.expire();
  await expect(request).toBeHidden();
  await waitForNextTap(tauri);
  expect(await tauri.evalJs(`window.e2e.nameAt(${at})`)).toBe("Privacy");
  await tauri.evalJs(`(window.e2e.up(${at}), true)`);
  expect(await opened(tauri)).toEqual([]);

  // The finger comes down just after.
  const second = await showFakeRequest(tauri);
  await expect(request).toBeVisible();
  await tauri.evalJs(`(() => {
    const dialogs = [...document.querySelectorAll("[role=dialog]")];
    const request = dialogs.find((dialog) => dialog.innerText.includes("Fake sender"));
    window.e2e.whenGone(request, () => {
      window.e2e.second = window.e2e.nameAt(${at});
      window.e2e.tap(${at});
    });
    return true;
  })()`);
  await second.expire();
  await expect.poll(() => secondTap(tauri)).toBe("Privacy");
  expect(await opened(tauri)).toEqual([]);

  await waitForNextTap(tauri);
  await tauri.evalJs(`(window.e2e.tap(${at}), true)`);
  await expect.poll(() => opened(tauri)).toEqual(["plugin:shell|open"]);
});

/** Opens Settings with its Close button over the actions of a device. Returns the shared point. */
async function openSettingsOverActions(tauri: Tauri) {
  await addPeers(tauri, 14);
  await tauri.evalJs(`(window.e2e.button("header", "Settings").click(), true)`);
  await expect
    .poll(() =>
      tauri.evalJs(`document.querySelector("[role=dialog] button[aria-label=Close]") !== null`),
    )
    .toBe(true);
  return pointOf(
    tauri,
    `(() => {
      const main = document.querySelector("main");
      const close = window.e2e.button("[role=dialog]", "Close");
      const middle = (element) => {
        const { top, height } = element.getBoundingClientRect();
        return top + height / 2;
      };
      const below = [...main.querySelectorAll(".peer-actions-trigger")]
        .find((actions) => middle(actions) >= middle(close));
      if (!below) return null;
      main.scrollTop += middle(below) - middle(close);
      return window.e2e.shared(close, below);
    })()`,
  );
}

test("read-the-privacy-policy: the second half of a double tap on Close does not press what was behind Settings", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await preparePage(tauri);
  const point = JSON.stringify(await openSettingsOverActions(tauri));

  await tauri.evalJs(`(window.e2e.doubleTap(${point}), true)`);

  await expect.poll(() => secondTap(tauri)).toMatch(/Device \d+/);
  await expect(screen.getByRole("dialog", "Settings")).toBeHidden();
  await expect(screen.getByRole("menu")).toHaveCount(0);

  await waitForNextTap(tauri);
  await tauri.evalJs(`(window.e2e.tap(${point}), true)`);
  await expect(screen.getByRole("menu")).toBeVisible();
});

test("read-the-privacy-policy: a tap just after the handle closes Settings does not press what was behind it", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await preparePage(tauri);
  const point = JSON.stringify(await openSettingsOverActions(tauri));

  await tauri.evalJs(`(() => {
    const dialog = document.querySelector("[role=dialog]");
    const { left, width, top } = dialog.getBoundingClientRect();
    const from = { x: left + width / 2, y: top + 12 };
    const handle = document.elementFromPoint(from.x, from.y).closest("[aria-hidden=true]");
    window.e2e.whenGone(dialog, () => {
      window.e2e.second = window.e2e.nameAt(${point});
      window.e2e.tap(${point});
    });
    window.e2e.down(from);
    window.e2e.move({ x: from.x, y: from.y + 40 });
    // The finger holds the handle, wherever it is.
    handle.dispatchEvent(new PointerEvent("pointerup", {
      bubbles: true, pointerId: 7, pointerType: "touch", clientX: from.x, clientY: from.y + 120,
    }));
    return true;
  })()`);

  await expect.poll(() => secondTap(tauri)).toMatch(/Device \d+/);
  await expect(screen.getByRole("dialog", "Settings")).toBeHidden();
  await expect(screen.getByRole("menu")).toHaveCount(0);
});

test("send-files-from-menu: the second half of a double tap on the menu does not press the device behind it", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await preparePage(tauri);
  await addPeers(tauri, 3);
  await expect(screen.getByText("Device 3", { exact: true })).toBeVisible();
  await tauri.evalJs(`(() => {
    const { left, top, width, height } = document
      .querySelector(".peer-actions-trigger")
      .getBoundingClientRect();
    window.e2e.tap({ x: left + width / 2, y: top + height / 2 });
    return true;
  })()`);
  await expect(screen.getByRole("menu")).toBeVisible();
  const point = JSON.stringify(
    await pointOf(
      tauri,
      `(() => {
        const behind = document.querySelectorAll(".peer-actions-trigger")[1];
        const items = [...document.querySelectorAll("[role=menuitem]")];
        return items.map((item) => window.e2e.shared(item, behind)).find(Boolean) ?? null;
      })()`,
    ),
  );

  await tauri.evalJs(`(window.e2e.doubleTap(${point}), true)`);

  await expect.poll(() => secondTap(tauri)).toMatch(/Device \d/);
  expect(await opened(tauri)).toEqual(["plugin:dialog|open"]);
  await expect(screen.getByRole("menu")).toHaveCount(0);

  await waitForNextTap(tauri);
  await tauri.evalJs(`(window.e2e.tap(${point}), true)`);
  await expect(screen.getByRole("menu")).toBeVisible();
});

test("use-settings-with-the-keyboard: Enter just after a tap closes Settings opens it again, with the focus", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await preparePage(tauri);
  await screen.getByRole("button", "Settings").tap();
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeFocused();
  const point = await pointOf(
    tauri,
    `(() => {
      const close = window.e2e.button("[role=dialog]", "Close");
      return window.e2e.shared(close, close);
    })()`,
  );

  await tauri.evalJs(`(() => {
    const close = window.e2e.button("[role=dialog]", "Close");
    window.e2e.whenGone(close.closest("[role=dialog]"), () => {
      const button = window.e2e.button("header", "Settings");
      const key = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
      button.focus();
      // As a browser does it: a click without a pointer, unless the page stopped the key.
      if (button.dispatchEvent(new KeyboardEvent("keydown", key))) button.click();
      window.e2e.second = "Enter";
    });
    window.e2e.tap(${JSON.stringify(point)});
    return true;
  })()`);

  await expect.poll(() => secondTap(tauri)).toBe("Enter");
  await expect(settings).toBeFocused();
  await pressTab(tauri);
  await expect(settings.getByRole("textbox").first()).toBeFocused();
});

test("use-settings-with-the-keyboard: a press just after Escape works at once", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await preparePage(tauri);
  await screen.getByRole("button", "Settings").tap();
  const settings = screen.getByRole("dialog", "Settings");
  await expect(settings).toBeFocused();

  await tauri.evalJs(`(() => {
    const dialog = document.querySelector("[role=dialog]");
    const button = window.e2e.button("header", "Add device over the internet");
    window.e2e.whenGone(dialog, () => {
      const { left, top, width, height } = button.getBoundingClientRect();
      const point = { x: left + width / 2, y: top + height / 2 };
      window.e2e.second = window.e2e.nameAt(point);
      window.e2e.tap(point);
    });
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    return true;
  })()`);

  await expect.poll(() => secondTap(tauri)).toBe("Add device over the internet");
  await expect(settings).toBeHidden();
  await expect(screen.getByRole("dialog")).toBeFocused();
});
