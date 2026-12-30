import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";
import { test, waitToAnswer } from "./fixtures.ts";

type Tauri = TauriFixtures["tauri"];
import { onPhone, openPhone } from "./phone-page.ts";

const title = "Share usage information?";

test.afterEach(async ({ app, tauri }) => {
  await tauri.resize(600, 600).catch(() => {});
  await tauri.invoke("set_usage_sharing", { enabled: false }).catch(() => {});
  await app.clearState();
});

async function makePending(app: { restart: () => Promise<void> }, tauri: Tauri) {
  await tauri.invoke("e2e_reset_usage_sharing");
  await app.restart();
}

/** The reading time of the answer guard: 500 ms after the question appears. */
async function waitForGuard(tauri: Tauri) {
  const seen = Number(await tauri.evalJs("performance.now()"));
  await expect
    .poll(async () => ((await tauri.evalJs("performance.now()")) as number) - seen)
    .toBeGreaterThan(600);
}

function savedSettings(destination: string) {
  return JSON.parse(readFileSync(path.join(destination, "../settings.json"), "utf8"));
}

test("share-usage-information: Share saves yes and the switch shows it after a reload", async ({
  app,
  destination,
  screen,
  tauri,
}) => {
  await app.open();
  await makePending(app, tauri);
  const dialog = screen.getByRole("dialog", title);
  await expect(dialog).toBeVisible();
  await waitForGuard(tauri);
  await expect(dialog.getByRole("button", "No, thanks")).toBeVisible();
  await expect(dialog.getByRole("button", "Share")).toBeVisible();
  await dialog.getByRole("button", "Share").tap();
  await expect(dialog).toBeHidden();
  expect(await tauri.invoke("get_usage_sharing")).toEqual({ ask: false, enabled: true });
  expect(savedSettings(destination)).toMatchObject({
    usage_answered_version: 1,
    usage_accepted_version: 1,
  });

  await app.restart();
  await screen.getByRole("button", "Settings").tap();
  const option = screen
    .getByRole("dialog", "Settings")
    .getByRole("switch", "Share usage information");
  await expect(option).toBeChecked();
});

test("share-usage-information: No, thanks saves no and the question does not return", async ({
  app,
  destination,
  screen,
  tauri,
}) => {
  await app.open();
  await makePending(app, tauri);
  const dialog = screen.getByRole("dialog", title);
  await expect(dialog).toBeVisible();
  await waitForGuard(tauri);
  await dialog.getByRole("button", "No, thanks").tap();
  await expect(dialog).toBeHidden();
  expect(await tauri.invoke("get_usage_sharing")).toEqual({ ask: false, enabled: false });
  expect(savedSettings(destination)).toMatchObject({
    usage_answered_version: 1,
    usage_accepted_version: 0,
  });
  await app.restart();
  await expect(screen.getByRole("dialog", title)).toBeHidden();
});

test("share-usage-information: Escape answers no", async ({ app, screen, tauri }) => {
  await app.open();
  await makePending(app, tauri);
  const dialog = screen.getByRole("dialog", title);
  await expect(dialog).toBeVisible();
  await waitForGuard(tauri);
  await dialog.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await tauri.invoke("get_usage_sharing")).toEqual({ ask: false, enabled: false });
});

test("share-usage-information: an incoming request comes first and the question returns after", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await makePending(app, tauri);
  await tauri.evalJs(
    `window.__TAURI__.event.emit("transfer:incoming", ${JSON.stringify({
      transfer_id: "usage-order",
      sender_device_id: "usage-sender",
      sender: {
        device_id: "usage-sender",
        display_name: "Usage sender",
        hostname: "usage",
        platform: "linux",
      },
      item_count: 1,
      total_size: 10,
    })}).then(() => true)`,
  );
  await expect(screen.getByRole("dialog", "Incoming transfer")).toBeVisible();
  await expect(screen.getByRole("dialog", title)).toBeHidden();
  await waitToAnswer(tauri);
  await screen.getByRole("dialog", "Incoming transfer").getByRole("button", "Reject").tap();
  await expect(screen.getByRole("dialog", title)).toBeVisible();
  await waitForGuard(tauri);
  await screen.getByRole("dialog", title).getByRole("button", "No, thanks").tap();
  await expect(screen.getByRole("dialog", title)).toBeHidden();
  expect(await tauri.invoke("get_usage_sharing")).toEqual({ ask: false, enabled: false });
});

test("share-usage-information: the question fits at 480 by 360 and only the middle scrolls", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await makePending(app, tauri);
  await tauri.resize(480, 360);
  const dialog = screen.getByRole("dialog", title);
  await expect(dialog).toBeVisible();
  const layout = () =>
    tauri.evalJs(`(() => {
      const panel = document.querySelector("[role=dialog]");
      const title = panel.querySelector("h2").getBoundingClientRect();
      const buttons = [...panel.querySelectorAll("button")].filter((b) =>
        ["No, thanks", "Share"].includes(b.textContent.trim()),
      ).map((b) => b.getBoundingClientRect());
      const scroll = panel.querySelector("section");
      return {
        titleWhole: title.top >= 0 && title.bottom <= 360 && title.left >= 0 && title.right <= 480,
        buttonsWhole: buttons.length === 2 && buttons.every((b) => b.top >= 0 && b.bottom <= 360 && b.left >= 0 && b.right <= 480),
        equalWidths: buttons.length === 2 && Math.abs(buttons[0].width - buttons[1].width) < 1,
        scrolls: scroll.scrollHeight > scroll.clientHeight,
        panelScrolls: panel.scrollHeight <= panel.clientHeight + 1,
      };
    })()`);
  await expect.poll(layout).toEqual({
    titleWhole: true,
    buttonsWhole: true,
    equalWidths: true,
    scrolls: true,
    panelScrolls: true,
  });
  await waitForGuard(tauri);
  await dialog.getByRole("button", "No, thanks").tap();
});

test("share-usage-information: the switch follows the answer and saves again", async ({
  app,
  destination,
  screen,
  tauri,
}) => {
  await app.open();
  await screen.getByRole("button", "Settings").tap();
  const option = screen
    .getByRole("dialog", "Settings")
    .getByRole("switch", "Share usage information");
  await expect(option).not.toBeChecked();
  await option.tap();
  await expect(option).toBeChecked();
  expect(savedSettings(destination)).toMatchObject({ usage_accepted_version: 1 });
  await app.restart();
  await screen.getByRole("button", "Settings").tap();
  await expect(option).toBeChecked();
  await option.tap();
  await expect(option).not.toBeChecked();
  expect(savedSettings(destination)).toMatchObject({ usage_accepted_version: 0 });
});

test("share-usage-information: on a phone each reason sits below its item", async ({
  app,
  tauri,
}) => {
  await app.open();
  await openPhone(tauri, { platform: "android", usagePending: true });
  await expect
    .poll(() => onPhone(tauri, "phone.text().includes('Share usage information?')"))
    .toBe(true);
  const layout = (await onPhone(
    tauri,
    `(() => {
      const panel = phone.button("Settings")[0].ownerDocument.querySelector("[role=dialog]");
      const cells = [...panel.querySelectorAll("tbody td")];
      const textLeft = (cell) => cell.getBoundingClientRect().left + parseFloat(getComputedStyle(cell).paddingLeft);
      const first = cells[0].getBoundingClientRect();
      const reason = cells[1].getBoundingClientRect();
      const headers = [...panel.querySelectorAll("th")];
      return {
        below: reason.top >= first.bottom - 1,
        sameColumn: Math.abs(textLeft(cells[1]) - textLeft(cells[0])) < 1,
        hasClose: [...panel.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Close"),
        tableRole: panel.querySelector("table")?.getAttribute("role"),
        headerRoles: headers.map((h) => h.getAttribute("role")),
        rowRole: panel.querySelector("tbody tr")?.getAttribute("role"),
        cellRoles: cells.slice(0, 2).map((c) => c.getAttribute("role")),
        linkHeight: [...panel.querySelectorAll("section button")][0].getBoundingClientRect().height,
        underlined: getComputedStyle(panel.querySelector("section button")).textDecorationLine,
        headersHidden: headers.length === 2 && headers.every((h) => h.getBoundingClientRect().width <= 2),
      };
    })()`,
  )) as {
    below: boolean;
    sameColumn: boolean;
    hasClose: boolean;
    tableRole: string | null;
    headerRoles: string[];
    rowRole: string | null;
    cellRoles: string[];
    headersHidden: boolean;
    linkHeight: number;
    underlined: string;
  };
  expect(layout.below).toBe(true);
  expect(layout.sameColumn).toBe(true);
  expect(layout.hasClose).toBe(false);
  // The link is part of the sentence, not a button of the size of a finger.
  expect(layout.linkHeight).toBeLessThanOrEqual(20);
  expect(layout.underlined).toBe("underline");
  expect(layout.tableRole).toBe("table");
  expect(layout.headerRoles).toEqual(["columnheader", "columnheader"]);
  expect(layout.rowRole).toBe("row");
  expect(layout.cellRoles).toEqual(["cell", "cell"]);
  expect(layout.headersHidden).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 600));
  await onPhone(tauri, `(phone.button("Share")[0].click(), true)`);
  await expect.poll(() => onPhone(tauri, "phone.usage.enabled")).toBe(true);
  await expect.poll(() => onPhone(tauri, "phone.usage.ask")).toBe(false);
});

test("share-usage-information: a failed save keeps the dialog, the message, and the focus", async ({
  app,
  tauri,
}) => {
  await app.open();
  await openPhone(tauri, { platform: "android", usagePending: true });
  await expect
    .poll(() => onPhone(tauri, "phone.text().includes('Share usage information?')"))
    .toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 600));
  await onPhone(tauri, `(phone.failing = "set_usage_sharing", true)`);
  await onPhone(tauri, `(phone.button("Share")[0].click(), true)`);
  await expect
    .poll(() =>
      onPhone(tauri, "phone.text().includes('Could not complete the operation. Try again.')"),
    )
    .toBe(true);
  const inside = await onPhone(
    tauri,
    `(() => {
      const page = phone.button("Settings")[0].ownerDocument;
      const panel = page.querySelector("[role=dialog]");
      return Boolean(panel && panel.contains(page.activeElement) && page.activeElement !== page.body);
    })()`,
  );
  expect(inside).toBe(true);
  expect(await onPhone(tauri, "phone.usage.ask")).toBe(true);
  await onPhone(tauri, `(phone.failing = "", true)`);
  await onPhone(tauri, `(phone.button("Share")[0].click(), true)`);
  await expect.poll(() => onPhone(tauri, "phone.usage.enabled")).toBe(true);
});

test("share-usage-information: Back on a phone answers no and leaves no step", async ({
  app,
  tauri,
}) => {
  await app.open();
  await openPhone(tauri, { platform: "android", usagePending: true });
  await expect
    .poll(() => onPhone(tauri, "phone.text().includes('Share usage information?')"))
    .toBe(true);
  const withStep = await onPhone(
    tauri,
    `phone.button("Settings")[0].ownerDocument.defaultView.history.state?.__TSR_index`,
  );
  await onPhone(
    tauri,
    `(() => { phone.button("Settings")[0].ownerDocument.defaultView.history.back(); return true; })()`,
  );
  await expect.poll(() => onPhone(tauri, "phone.usage.ask")).toBe(false);
  expect(await onPhone(tauri, "phone.usage.enabled")).toBe(false);
  await expect
    .poll(() => onPhone(tauri, "phone.text().includes('Share usage information?')"))
    .toBe(false);
  expect(
    await onPhone(
      tauri,
      `phone.button("Settings")[0].ownerDocument.defaultView.history.state?.__TSR_index`,
    ),
  ).toBe((withStep as number) - 1);
});

test("share-usage-information: the question waits while Settings is open", async ({
  app,
  tauri,
}) => {
  await app.open();
  await openPhone(tauri, { platform: "android", usagePending: true });
  await expect.poll(() => onPhone(tauri, "phone.button('Settings').length")).toBe(1);
  await onPhone(tauri, `(phone.button("Settings")[0].click(), true)`);
  await expect.poll(() => onPhone(tauri, "phone.button('Close').length")).toBe(1);
  expect(await onPhone(tauri, "phone.text().includes('Share usage information?')")).toBe(false);
  await onPhone(tauri, `(phone.button("Close")[0].click(), true)`);
  await expect
    .poll(() => onPhone(tauri, "phone.text().includes('Share usage information?')"))
    .toBe(true);
});

const fitsAtSmallWindow = (tauri: Tauri) =>
  tauri.evalJs(`(() => {
    const panel = document.querySelector("[role=dialog]");
    const title = panel.querySelector("h2").getBoundingClientRect();
    const description = panel.querySelector("h2").nextElementSibling.getBoundingClientRect();
    // The last two buttons are the footer pair; the privacy link scrolls.
    const buttons = [...panel.querySelectorAll("button")].slice(-2).map((b) => b.getBoundingClientRect());
    const inside = (box) => box.top >= 0 && box.bottom <= 360 && box.left >= 0 && box.right <= 480;
    return {
      titleWhole: inside(title),
      descriptionWhole: inside(description),
      descriptionClipped: panel.querySelector("h2").nextElementSibling.scrollHeight >
        panel.querySelector("h2").nextElementSibling.clientHeight,
      buttonsWhole: buttons.length === 2 && buttons.every(inside),
    };
  })()`);

test("share-usage-information: Portuguese and Spanish fit at 480 by 360", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  for (const [language, dialogName] of [
    ["pt", "Compartilhar informações de uso?"],
    ["es", "¿Compartir información de uso?"],
  ] as const) {
    // The language detector reads the cached language on startup.
    await tauri.evalJs(`localStorage.setItem("dukto:language", "${language}"); true`);
    await makePending(app, tauri);
    await tauri.resize(480, 360);
    await expect(screen.getByRole("dialog", dialogName)).toBeVisible();
    await expect
      .poll(() => fitsAtSmallWindow(tauri))
      .toEqual({
        titleWhole: true,
        descriptionWhole: true,
        descriptionClipped: false,
        buttonsWhole: true,
      });
  }
  await tauri.resize(600, 600);
});

test("share-usage-information: a phone with room shows the whole list without scrolling", async ({
  app,
  tauri,
}) => {
  await app.open();
  await openPhone(tauri, { platform: "android", usagePending: true, width: 412, height: 780 });
  await expect
    .poll(() => onPhone(tauri, "phone.text().includes('Share usage information?')"))
    .toBe(true);
  // The area for the finger around the link must not count as content to scroll.
  await expect
    .poll(() =>
      onPhone(
        tauri,
        `(() => {
          const area = phone.button("Settings")[0].ownerDocument.querySelector("[role=dialog] section");
          return area.scrollHeight - area.clientHeight;
        })()`,
      ),
    )
    .toBe(0);
});

test("share-usage-information: a sending counts after yes, and no erases the totals", async ({
  app,
  destination,
  receiver,
  tauri,
}) => {
  await app.open();
  const file = path.join(destination, "../usage.json");
  expect(existsSync(file)).toBe(false);
  await tauri.invoke("set_usage_sharing", { enabled: true });

  await receiver.receive(1024);
  await expect
    .poll(() => {
      if (!existsSync(file)) return undefined;
      // A real device of the network can change `found_device`.
      const { transfers, routes } = JSON.parse(readFileSync(file, "utf8"));
      return { transfers, routes };
    })
    .toEqual({
      transfers: { completed: 1, canceled: 0, failed: {} },
      routes: { local: 1, direct: 0, relay: 0 },
    });

  await tauri.invoke("set_usage_sharing", { enabled: false });
  expect(existsSync(file)).toBe(false);
});

test("share-usage-information: Settings fits in the window as it opens", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await tauri.resize(600, 600);
  await screen.getByRole("button", "Settings").tap();
  await expect(screen.getByRole("dialog", "Settings")).toBeVisible();
  await expect
    .poll(() =>
      tauri.evalJs(
        `(() => { const d = document.querySelector("[role=dialog]"); return d.scrollHeight <= d.clientHeight; })()`,
      ),
    )
    .toBe(true);
});
