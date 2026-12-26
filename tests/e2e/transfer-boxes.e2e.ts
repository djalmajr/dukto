import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Screen, expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";
import { pressTab, test } from "./fixtures.ts";

type Tauri = TauriFixtures["tauri"];

const MB = 1024 * 1024;
const peer = {
  device_id: "boxes-peer",
  display_name: "Box device",
  hostname: "box",
  platform: "linux",
  addresses: ["192.168.0.250"],
  port: 4242,
  protocol_version: "0.2",
};
const arrow = "Transfers with Box device (box)";
const actions = "Actions for Box device (box)";

interface Item {
  name: string;
  size: number;
  kind?: "File" | "Directory";
}

const files = (...names: string[]): Item[] => names.map((name) => ({ name, size: 2 * MB }));

/** Transfers that only the page knows, to control each event of them. */
function transfer(tauri: Tauri, id: string, items: Item[]) {
  const total = items.reduce((sum, { size }) => sum + size, 0);
  const descriptors = items.map(({ name, size, kind = "File" }) => ({
    item_id: `${id}-${name}`,
    name,
    kind,
    size_bytes: size,
    item_count: 1,
  }));
  const at = (sent: number) => ({
    transfer_id: id,
    bytes_sent: sent,
    bytes_total: total,
    speed_bps: 2 * MB,
    percent: total > 0 ? (sent / total) * 100 : 0,
  });
  const request = async () => {
    await tauri.emit("transfer:incoming", {
      transfer_id: id,
      sender_device_id: peer.device_id,
      sender: peer,
      item_count: items.length,
      total_size: total,
    });
    await tauri.emit("transfer:accepted", id);
  };
  return {
    /** Accepts a request without a list, whose items come one by one with `begin`. */
    receiveWithoutList: async () => {
      await request();
      await tauri.emit("transfer:progress", at(0));
    },
    begin: (name: string, sent: number) =>
      tauri.emit("transfer:progress", {
        ...at(sent),
        items: descriptors.filter((item) => item.name === name),
      }),
    receive: async () => {
      await request();
      await tauri.emit("transfer:progress", { ...at(0), items: descriptors });
    },
    send: async () => {
      await tauri.emit("transfer:send-started", {
        transfer_id: id,
        peer_device_id: peer.device_id,
      });
      await tauri.emit("transfer:send-accepted", { transfer_id: id });
      await tauri.emit("transfer:progress", { ...at(0), items: descriptors });
    },
    progress: (sent: number, name: string, bytes: number, completed = false) =>
      tauri.emit("transfer:progress", {
        ...at(sent),
        item_progress: {
          item_id: `${id}-${name}`,
          bytes_sent: bytes,
          bytes_total: items.find((item) => item.name === name)?.size,
          completed,
        },
      }),
    received: () =>
      tauri.emit("transfer:complete", {
        transfer_id: id,
        items_received: items.length,
        bytes_received: total,
      }),
    sent: () => tauri.emit("transfer:send-complete", { transfer_id: id, bytes_sent: total }),
    receiveFailed: () =>
      tauri.emit("transfer:receive-error", { transfer_id: id, error: "connection lost" }),
  };
}

async function openWithPeer(app: { open: () => Promise<unknown> }, tauri: Tauri, screen: Screen) {
  await app.open();
  await tauri.emit("peer:found", peer);
  await expect(screen.getByRole("button", actions)).toBeVisible();
}

/** The boxes from the top: the id, the title, and what is open. */
const boxes = (tauri: Tauri) =>
  tauri.evalJs(`[...document.querySelectorAll("[data-transfer-id]")].map((box) => [
    box.dataset.transferId,
    box.querySelector("output").innerText,
    box.querySelector("[aria-expanded]").getAttribute("aria-expanded") === "true" ? "open" : "closed",
  ].join(" | "))`);

/** What one box shows inside. */
const content = (tauri: Tauri, id: string) =>
  tauri.evalJs(`(() => {
    const box = document.querySelector('[data-transfer-id="${id}"]');
    return {
      numbers: box.querySelector("output").parentElement.nextElementSibling?.innerText,
      items: [...box.querySelectorAll("li")].map((item) => {
        const progress = item.querySelector("[role=progressbar]");
        return [progress.ariaLabel, progress.innerText, progress.getAttribute("aria-valuenow"),
          item.querySelectorAll("svg").length === 2 ? "✓" : ""].join(" ").trim();
      }),
      buttons: [...box.querySelectorAll("button")].map((b) => b.innerText).filter(Boolean),
      separator: [box.querySelector("[data-total-bar]") ? "bar" : "",
        getComputedStyle(box.lastElementChild).borderTopWidth === "0px" ? "" : "line"].join(""),
    };
  })()`);

/** The line below the name of the device, and what a screen reader hears of it. */
const summary = (tauri: Tauri) =>
  tauri.evalJs(`(() => {
    const line = document.querySelector("[data-peer-id=boxes-peer] p[title] ").parentElement
      .nextElementSibling;
    return [line.innerText, line.querySelector("output")?.innerText ?? null];
  })()`);

/** Waits longer than a tap that was on its way takes, by the clock of the page. */
async function waitForNextTap(tauri: Tauri) {
  const now = async () => Number(await tauri.evalJs("performance.now()"));
  const from = await now();
  await expect.poll(async () => (await now()) - from).toBeGreaterThan(350);
}

test.afterEach(async ({ app }) => {
  await app.clearState();
});

test("send-to-several-devices: each transfer is a box with its own files, numbers, and actions", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  const first = transfer(tauri, "first", [
    ...files("beach.jpg", "sunset.jpg", "harbor.jpg"),
    { name: "empty.txt", size: 0 },
  ]);
  const second = transfer(tauri, "second", [{ name: "photos", size: 4 * MB, kind: "Directory" }]);
  await first.receive();
  await second.send();
  await first.progress(2 * MB, "beach.jpg", 2 * MB, true);
  await first.progress(3.2 * MB, "sunset.jpg", 1.2 * MB);
  await second.progress(1 * MB, "photos", 1 * MB);

  // The newest is on top.
  await expect
    .poll(() => boxes(tauri))
    .toEqual(["second | ↑ Sending 1 item | open", "first | ↓ Receiving 4 files | open"]);
  await expect
    .poll(() => content(tauri, "first"))
    .toEqual({
      numbers: "3.2 / 6.0 MB · 2.0 MB/s",
      items: [
        "beach.jpg 2.0 MB 100 ✓",
        "sunset.jpg 60% 60",
        "harbor.jpg Waiting 0",
        "empty.txt Waiting 0",
      ],
      buttons: ["Cancel"],
      separator: "bar",
    });
  await expect
    .poll(() => content(tauri, "second"))
    .toMatchObject({ items: ["photos 25% 25"], buttons: ["Cancel"] });
  // Two transfers, so each button says which one it is about.
  await expect(screen.getByRole("button", "Cancel: Receiving 4 files, beach.jpg")).toBeVisible();
  await expect(screen.getByRole("button", "Cancel: Sending 1 item, photos")).toBeVisible();

  await first.receiveFailed();
  await second.sent();
  // The state changes and the place does not.
  await expect
    .poll(() => boxes(tauri))
    .toEqual(["second | ↑ 1 item sent | open", "first | ↓ 1 of 4 files received | open"]);
  expect(await content(tauri, "first")).toEqual({
    numbers: "Connection lost.",
    items: [
      "beach.jpg 2.0 MB 100 ✓",
      "sunset.jpg Not received 60",
      "harbor.jpg Not received 0",
      "empty.txt Not received 0",
    ],
    buttons: ["Dismiss"],
    separator: "line",
  });
  expect(await content(tauri, "second")).toEqual({
    numbers: "4.0 MB",
    items: ["photos 4.0 MB 100 ✓"],
    buttons: ["Dismiss"],
    separator: "line",
  });
});

test("send-to-several-devices: progress keeps the box, its focus, its scroll, and its state", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  const names = Array.from({ length: 30 }, (_, index) => `picture-${index}.jpg`);
  const running = transfer(tauri, "running", files(...names));
  await running.receive();
  await expect(screen.getByRole("button", "Cancel")).toBeVisible();
  await screen.getByRole("button", "Cancel").focus();
  await tauri.evalJs(`(() => {
    const box = document.querySelector("[data-transfer-id=running]");
    const list = box.querySelector("ul");
    list.scrollTop = 120;
    window.e2eBefore = [box, list, list.children[0], document.activeElement];
    return true;
  })()`);

  for (let step = 1; step <= 5; step++)
    await running.progress(step * 1000, "picture-0.jpg", step * 1000);
  await running.progress(2 * MB, "picture-0.jpg", 2 * MB, true);

  await expect
    .poll(async () => (await content(tauri, "running")) as object)
    .toMatchObject({
      numbers: "2.0 / 60.0 MB · 2.0 MB/s",
    });
  expect(
    await tauri.evalJs(`(() => {
      const box = document.querySelector("[data-transfer-id=running]");
      const list = box.querySelector("ul");
      const after = [box, list, list.children[0], document.activeElement];
      return { same: after.map((node, i) => node === window.e2eBefore[i]), scroll: list.scrollTop };
    })()`),
  ).toEqual({ same: [true, true, true, true], scroll: 120 });

  // Collapsed by the person, and progress does not open it.
  await screen.getByRole("button", "Receiving 30 files").press("Enter");
  await running.progress(3 * MB, "picture-1.jpg", 1 * MB);
  await expect.poll(() => boxes(tauri)).toEqual(["running | ↓ Receiving 30 files | closed"]);
  await expect(screen.getByRole("button", "Cancel")).toBeHidden();
  await expect(screen.getByRole("button", "Receiving 30 files")).toBeFocused();
});

test("accept-a-transfer: the last one that ended stays open, and Dismiss all takes only what finished", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  const all = ["a", "b", "c", "d"].map((id) => transfer(tauri, id, files(`${id}.jpg`)));
  const [a, b, c, d] = all;
  for (const one of all) await one.receive();
  await a.received();
  await expect.poll(() => boxes(tauri)).toContain("a | ↓ 1 file received | open");
  await expect(screen.getByRole("button", "Dismiss all")).toBeHidden();
  await b.received();
  await expect
    .poll(() => boxes(tauri))
    .toEqual([
      "d | ↓ Receiving 1 file | open",
      "c | ↓ Receiving 1 file | open",
      "b | ↓ 1 file received | open",
      "a | ↓ 1 file received | closed",
    ]);

  await d.receiveFailed();
  await screen.getByRole("button", "Dismiss all").press("Enter");
  await expect
    .poll(() => boxes(tauri))
    .toEqual(["d | ↓ Failed | open", "c | ↓ Receiving 1 file | open"]);
  await expect(screen.getByRole("button", "Dismiss all")).toBeHidden();
  await expect(screen.getByRole("button", actions)).toBeFocused();

  // One that the person collapsed opens when it fails.
  await screen.getByRole("button", "Receiving 1 file, c.jpg", { exact: true }).press("Enter");
  await expect.poll(() => boxes(tauri)).toContain("c | ↓ Receiving 1 file | closed");
  await c.receiveFailed();
  await expect.poll(() => boxes(tauri)).toEqual(["d | ↓ Failed | open", "c | ↓ Failed | open"]);
});

test("send-with-the-keyboard: the focus goes to the summary of a transfer that ends, which stays open", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  const one = transfer(tauri, "one", files("one.jpg"));
  const two = transfer(tauri, "two", files("two.jpg"));
  await one.receive();
  await two.receive();
  await screen.getByRole("button", "Cancel: Receiving 1 file, one.jpg").focus();

  await one.received();
  const summaryOfOne = screen.getByRole("button", "1 file received, one.jpg", { exact: true });
  await expect(summaryOfOne).toBeFocused();
  await two.received();

  await expect
    .poll(() => boxes(tauri))
    .toEqual(["two | ↓ 1 file received | open", "one | ↓ 1 file received | open"]);
  await expect(summaryOfOne).toBeFocused();
});

test("accept-a-transfer: a list that comes one item at a time is counted once it is whole", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  const whole = transfer(tauri, "whole", files("a.jpg", "b.jpg", "c.jpg"));
  await whole.receiveWithoutList();
  await expect.poll(() => boxes(tauri)).toEqual(["whole | ↓ Receiving... | open"]);
  // What a screen reader hears.
  await tauri.evalJs(`(() => {
    const title = document.querySelector("[data-transfer-id=whole] output");
    window.e2eHeard = [];
    new MutationObserver(() => {
      if (window.e2eHeard.at(-1) !== title.innerText) window.e2eHeard.push(title.innerText);
    }).observe(title, { characterData: true, childList: true, subtree: true });
    return true;
  })()`);
  await whole.begin("a.jpg", 0);
  await whole.progress(2 * MB, "a.jpg", 2 * MB, true);
  await whole.begin("b.jpg", 2 * MB);
  await expect
    .poll(() => content(tauri, "whole"))
    .toMatchObject({ items: ["a.jpg 2.0 MB 100 ✓", "b.jpg Waiting 0"] });
  expect(await boxes(tauri)).toEqual(["whole | ↓ Receiving... | open"]);
  await screen.getByRole("button", arrow).press("Enter");
  await expect.poll(() => summary(tauri)).toEqual(["↓ Receiving... · 33%", "↓ Receiving..."]);
  await screen.getByRole("button", arrow).press("Enter");
  expect(await tauri.evalJs("window.e2eHeard")).toEqual([]);
  await whole.begin("c.jpg", 4 * MB);
  await expect.poll(() => boxes(tauri)).toEqual(["whole | ↓ Receiving 3 files | open"]);

  const lost = transfer(tauri, "lost", files("d.jpg", "e.jpg", "f.jpg"));
  await lost.receiveWithoutList();
  await lost.begin("d.jpg", 0);
  await lost.progress(2 * MB, "d.jpg", 2 * MB, true);
  await lost.begin("e.jpg", 2 * MB);
  await lost.receiveFailed();
  await expect.poll(() => boxes(tauri)).toContain("lost | ↓ Failed | open");
  expect(await content(tauri, "lost")).toMatchObject({
    items: ["d.jpg 2.0 MB 100 ✓", "e.jpg Not received 0"],
  });
});

test("stop-or-lose-a-receive: a failed box opens although the system kept the release of the mouse", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  const one = transfer(tauri, "one", files("a.jpg"));
  await one.receive();
  await screen.getByRole("button", "Receiving 1 file").press("Enter");
  await expect.poll(() => boxes(tauri)).toEqual(["one | ↓ Receiving 1 file | closed"]);
  // With an ID of its own, because the browser moves the real mouse, without a button, by itself.
  const mouse = (selector: string, type: string, buttons: number) =>
    tauri.evalJs(`(() => {
      document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new PointerEvent(
        ${JSON.stringify(type)}, { bubbles: true, buttons: ${buttons}, pointerId: 8, pointerType: "mouse" }));
      return true;
    })()`);

  // On the card, nothing opens until the mouse moves without a button.
  await waitForNextTap(tauri); // The request was a dialog, which has just closed.
  await mouse("[data-transfer-toggle]", "pointerdown", 1);
  await one.receiveFailed();
  await expect.poll(() => boxes(tauri)).toEqual(["one | ↓ Failed | closed"]);
  await waitForNextTap(tauri);
  expect(await boxes(tauri)).toEqual(["one | ↓ Failed | closed"]);
  await mouse("header", "pointermove", 0);
  await expect.poll(() => boxes(tauri)).toEqual(["one | ↓ Failed | open"]);

  // The title bar moves the window, and does not hold the boxes at all.
  const two = transfer(tauri, "two", files("b.jpg"));
  await two.receive();
  await screen.getByRole("button", "Receiving 1 file, b.jpg").press("Enter");
  await waitForNextTap(tauri);
  await mouse("header", "pointerdown", 1);
  await two.receiveFailed();
  await expect.poll(() => boxes(tauri)).toContain("two | ↓ Failed | open");
});

test("open-the-received-files: Open folder is in the box, which says when it fails", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  // The page writes down that it was asked to open the folder, and no file manager opens.
  await tauri.evalJs(`(() => {
    const send = window.fetch;
    window.e2eOpened = 0;
    window.e2eFolder = "error";
    window.fetch = (input, init) => {
      if (!String(input.url ?? input).endsWith("/open_destination_directory")) return send(input, init);
      window.e2eOpened++;
      const headers = { "Content-Type": window.e2eFolder === "ok" ? "application/json" : "text/plain",
        "Tauri-Response": window.e2eFolder };
      return Promise.resolve(new Response(window.e2eFolder === "ok" ? "null" : "missing", { headers }));
    };
    return true;
  })()`);
  const one = transfer(tauri, "one", files("beach.jpg"));
  await one.receive();
  await one.received();
  await waitForNextTap(tauri);

  await screen.getByRole("button", "Open folder").tap();
  await expect(screen.getByRole("alert")).toHaveText("Could not open the destination folder.");

  await tauri.evalJs('window.e2eFolder = "ok"');
  await screen.getByRole("button", "Open folder").tap();
  await expect(screen.getByRole("alert")).toBeHidden();
  expect(await tauri.evalJs("window.e2eOpened")).toBe(2);
});

test("cancel-a-send: a transfer that ends under the finger does not turn the tap into another action", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  const older = transfer(tauri, "older", files("older.jpg"));
  const newer = transfer(tauri, "newer", files("newer.jpg"));
  await older.receive();
  await newer.receive();
  await newer.received();
  await expect.poll(() => boxes(tauri)).toContain("newer | ↓ 1 file received | open");
  await waitForNextTap(tauri);

  // The engine has no separate press and release, so the page creates the events of a finger.
  await tauri.evalJs(`(() => {
    const cancel = document.querySelector("[data-transfer-id=older] [data-transfer-abort]");
    const { x, y, width, height } = cancel.getBoundingClientRect();
    const at = { clientX: x + width / 4, clientY: y + height / 2 };
    const fire = (Type, type) => document.elementFromPoint(at.clientX, at.clientY).dispatchEvent(
      new Type(type, { ...at, bubbles: true, cancelable: true, detail: 1, pointerId: 7, pointerType: "touch" }));
    window.e2eRelease = () => {
      fire(PointerEvent, "pointerup");
      const under = document.elementFromPoint(at.clientX, at.clientY).closest("button")?.innerText;
      fire(PointerEvent, "click");
      return under;
    };
    fire(PointerEvent, "pointerdown");
    return true;
  })()`);
  await older.received();
  // Nothing moves while the finger is down, so Dismiss is now where Cancel was.
  await expect
    .poll(() => boxes(tauri))
    .toEqual(["newer | ↓ 1 file received | open", "older | ↓ 1 file received | open"]);
  expect(await tauri.evalJs("window.e2eRelease()")).toBe("Dismiss");

  await expect
    .poll(() => boxes(tauri))
    .toEqual(["newer | ↓ 1 file received | closed", "older | ↓ 1 file received | open"]);
  await waitForNextTap(tauri);
  await screen.getByRole("button", "Dismiss: 1 file received, older.jpg").tap();
  await expect.poll(() => boxes(tauri)).toEqual(["newer | ↓ 1 file received | closed"]);
});

test("send-refused-or-expired: a double tap on Dismiss does not act on the box that takes its place", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  for (const id of ["one", "two"]) {
    const failed = transfer(tauri, id, files(`${id}.jpg`));
    await failed.receive();
    await failed.receiveFailed();
  }
  await expect.poll(() => boxes(tauri)).toEqual(["two | ↓ Failed | open", "one | ↓ Failed | open"]);
  await waitForNextTap(tauri);

  // Two taps of the engine can be too far apart, so the page creates them at one point.
  const under = await tauri.evalJs(`(() => {
    const { x, y, width, height } = document
      .querySelector("[data-transfer-id=two] [data-transfer-dismiss]").getBoundingClientRect();
    const at = { clientX: x + width / 2, clientY: y + height / 2 };
    const target = () => document.elementFromPoint(at.clientX, at.clientY);
    const tap = () => {
      for (const type of ["pointerdown", "pointerup", "click"])
        target().dispatchEvent(new PointerEvent(type,
          { ...at, bubbles: true, cancelable: true, detail: 1, pointerId: 7, pointerType: "touch" }));
    };
    tap();
    const next = target().closest("[data-transfer-id]")?.dataset.transferId;
    const button = target().closest("button")?.innerText;
    tap();
    return [next, button];
  })()`);
  expect(under).toEqual(["one", "Dismiss"]);

  await expect.poll(() => boxes(tauri)).toEqual(["one | ↓ Failed | open"]);
  await waitForNextTap(tauri);
  await screen.getByRole("button", "Dismiss").tap();
  await expect.poll(() => boxes(tauri)).toEqual([]);
});

test("send-refused-or-expired: Try again puts an open box on top in place of the failed one", async ({
  app,
  receiver,
  screen,
  tauri,
}) => {
  await app.open();
  await receiver.offer(["notes.txt"]);
  // Nothing is sent: the page answers with an ID for each try.
  await tauri.evalJs(`(() => {
    const send = window.fetch;
    let count = 0;
    window.fetch = (input, init) =>
      String(input.url ?? input).endsWith("/send_to_peer")
        ? Promise.resolve(new Response(JSON.stringify("try-" + ++count), {
            headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } }))
        : send(input, init);
    return true;
  })()`);
  await screen.getByRole("button", "Actions for Test receiver (test)").press("Enter");
  await screen.getByRole("menuitem", "Add files").press("Enter");
  await screen.getByRole("button", "Send").press("Enter");
  await expect.poll(() => boxes(tauri)).toEqual(["try-1 | ↑ Waiting for confirmation... | open"]);
  await tauri.emit("transfer:rejected", "try-1");
  await expect.poll(() => boxes(tauri)).toEqual(["try-1 | ↑ Failed | open"]);

  await screen.getByRole("button", "Failed").press("Enter");
  await expect.poll(() => boxes(tauri)).toEqual(["try-1 | ↑ Failed | closed"]);
  await screen.getByRole("button", "Failed").press("Enter");
  await screen.getByRole("button", "Try again").press("Enter");
  await expect.poll(() => boxes(tauri)).toEqual(["try-2 | ↑ Waiting for confirmation... | open"]);
});

test("collapse-a-device: the header says what happens, and only the person opens it", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  await expect(screen.getByRole("button", arrow)).toBeHidden();
  const first = transfer(tauri, "first", files("a.jpg", "b.jpg", "c.jpg", "d.jpg"));
  const second = transfer(tauri, "second", files("e.jpg", "f.jpg", "g.jpg", "h.jpg"));
  await first.receive();
  const toggle = screen.getByRole("button", arrow);
  await expect(toggle).toBeVisible();
  expect(await summary(tauri)).toEqual(["box", null]);
  await toggle.press("Enter");

  await expect.poll(() => boxes(tauri)).toEqual([]);
  await first.progress(4 * MB, "a.jpg", 2 * MB, true);
  await expect
    .poll(() => summary(tauri))
    .toEqual(["↓ Receiving 4 files · 50%", "↓ Receiving 4 files"]);
  await expect(toggle).toBeFocused();
  const bar = () =>
    tauri.evalJs(`(() => {
      const total = document.querySelector("[data-total-bar]");
      const card = document.querySelector("[data-peer-id=boxes-peer]").getBoundingClientRect();
      return total && [total.firstElementChild.className.match(/bg-[\\w-]+/)[0],
        total.firstElementChild.style.width,
        Math.abs(card.bottom - total.getBoundingClientRect().bottom) <= 1];
    })()`);
  await expect.poll(bar).toEqual(["bg-transfer-receive", "50%", true]);

  await second.send();
  await expect
    .poll(() => summary(tauri))
    .toEqual(["2 transfers in progress · 25%", "2 transfers in progress"]);
  await expect.poll(bar).toEqual(["bg-primary", "25%", true]);
  await first.received();
  await expect.poll(() => summary(tauri)).toEqual(["↑ Sending 4 files · 0%", "↑ Sending 4 files"]);
  await expect.poll(bar).toEqual(["bg-transfer-send", "0%", true]);
  await second.sent();
  await expect.poll(() => summary(tauri)).toEqual(["2 transfers finished", "2 transfers finished"]);
  await expect.poll(bar).toBeNull();
  const third = transfer(tauri, "third", files("i.jpg"));
  await third.receive();
  await third.receiveFailed();
  await expect.poll(() => summary(tauri)).toEqual(["1 transfer failed", "1 transfer failed"]);
  expect(await boxes(tauri)).toEqual([]);

  await toggle.press("Enter");
  // As if the card had been open all the time.
  await expect
    .poll(() => boxes(tauri))
    .toEqual([
      "third | ↓ Failed | open",
      "second | ↑ 4 files sent | open",
      "first | ↓ 4 files received | closed",
    ]);
  expect(await summary(tauri)).toEqual(["box", null]);
});

test("collapse-a-device: the arrow takes the focus, does not reorder, and starts again without transfers", async ({
  app,
  screen,
  tauri,
}) => {
  await openWithPeer(app, tauri, screen);
  await tauri.emit("peer:found", { ...peer, device_id: "other", display_name: "Other" });
  const one = transfer(tauri, "one", files("a.jpg"));
  await one.receive();
  await screen.getByRole("button", "Cancel").focus();
  // WebKit does not focus a button on a real click, so the focus was still on Cancel.
  await tauri.evalJs('document.querySelector("[data-card-toggle]").click()');
  const toggle = screen.getByRole("button", arrow);
  await expect(toggle).toBeFocused();
  await expect.poll(() => boxes(tauri)).toEqual([]);

  const order = () =>
    tauri.evalJs('[...document.querySelectorAll("[data-order-id]")].map((e) => e.dataset.orderId)');
  const before = await order();
  expect(before).toHaveLength(2);
  await toggle.press("ArrowDown");
  await toggle.press("ArrowUp");
  expect(await order()).toEqual(before);
  await expect(toggle).toBeFocused();
  await pressTab(tauri);
  await expect(screen.getByRole("button", actions)).toBeFocused();

  await tauri.emit("transfer:cancelled", "one");
  await expect(toggle).toBeHidden();
  const two = transfer(tauri, "two", files("b.jpg"));
  await two.receive();
  await expect.poll(() => boxes(tauri)).toEqual(["two | ↓ Receiving 1 file | open"]);
});

test("collapse-a-device: the card opens when files are added, to show Send", async ({
  app,
  receiver,
  screen,
  tauri,
}) => {
  await app.open();
  await receiver.offer(["notes.txt"]);
  await tauri.emit("transfer:send-started", {
    transfer_id: "one",
    peer_device_id: "test-receiver",
  });
  const toggle = screen.getByRole("button", "Transfers with Test receiver (test)");
  await toggle.press("Enter");
  await expect.poll(() => boxes(tauri)).toEqual([]);

  await screen.getByRole("button", "Actions for Test receiver (test)").press("Enter");
  await screen.getByRole("menuitem", "Add files").press("Enter");

  await expect(screen.getByRole("button", "Send")).toBeVisible();
  await expect.poll(() => boxes(tauri)).toEqual(["one | ↑ Waiting for confirmation... | open"]);
});

test("collapse-a-device: the card opens when files are dropped on it, to show Send", async ({
  app,
  receiver,
  screen,
  tauri,
}) => {
  const directory = mkdtempSync(path.join(tmpdir(), "dukto-e2e-"));
  try {
    const file = path.join(directory, "dropped.txt");
    writeFileSync(file, "test");
    await app.open();
    await receiver.offer(["notes.txt"]);
    await tauri.emit("transfer:send-started", {
      transfer_id: "one",
      peer_device_id: "test-receiver",
    });
    await screen.getByRole("button", "Transfers with Test receiver (test)").press("Enter");
    await expect.poll(() => boxes(tauri)).toEqual([]);
    await expect(screen.getByRole("button", "Send")).toBeHidden();

    // The event of the system, in the pixels that it uses: those of the page on macOS.
    const position = await tauri.evalJs(`(() => {
      const card = document.querySelector("[data-peer-id=test-receiver]").getBoundingClientRect();
      const scale = navigator.platform.startsWith("Mac") ? 1 : window.devicePixelRatio;
      return { x: (card.left + card.width / 2) * scale, y: (card.top + card.height / 2) * scale };
    })()`);
    await tauri.emit("tauri://drag-drop", { paths: [file], position });

    await expect(screen.getByRole("button", "Send")).toBeVisible();
    await expect(screen.getByRole("button", "Remove dropped.txt")).toBeVisible();
    await expect.poll(() => boxes(tauri)).toEqual(["one | ↑ Waiting for confirmation... | open"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
