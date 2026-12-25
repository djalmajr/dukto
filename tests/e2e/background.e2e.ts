import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect } from "e2e";
import { answer, test as base, expectSent } from "./fixtures.ts";

interface MainWindow {
  /** Closes the window as its close button does. */
  close: () => Promise<void>;
  /** Shows the window as Open Dukto in the tray menu does. */
  open: () => Promise<void>;
  isVisible: () => Promise<unknown>;
}

const test = base.extend<{ mainWindow: MainWindow }>({
  mainWindow: async ({ tauri }, use) => {
    const label = "main";
    const mainWindow = {
      close: async () => void (await tauri.invoke("plugin:window|close", { label })),
      open: async () => void (await tauri.emit("e2e:open-from-tray")),
      isVisible: () => tauri.invoke("plugin:window|is_visible", { label }),
    };
    await tauri.invoke("set_run_in_background", { enabled: true });
    try {
      await use(mainWindow);
    } finally {
      // The next tests need the window, also when this one fails.
      if (!(await mainWindow.isVisible())) await mainWindow.open();
      await expect.poll(mainWindow.isVisible).toBe(true);
      await tauri.invoke("set_run_in_background", { enabled: false });
    }
  },
});

test.afterEach(async ({ app }) => {
  await app.clearState();
});

test("close-the-window-and-keep-receiving: a request that arrives with the window closed waits for its return", async ({
  app,
  destination,
  mainWindow,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const before = readdirSync(destination);
  const name = `${randomUUID()}.bin`;
  const content = randomBytes(300 * 1024);

  await mainWindow.close();
  await expect.poll(mainWindow.isVisible).toBe(false);
  const sending = send(name, content);
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toHaveCount(1, { timeout: 15_000 });
  expect(await mainWindow.isVisible()).toBe(false);
  expect(readdirSync(destination)).toEqual(before);

  await mainWindow.open();
  await expect.poll(mainWindow.isVisible).toBe(true);
  await expect(request.getByText("Test sender")).toBeVisible();
  await answer(tauri, request, "Accept");

  await expect(request).toBeHidden();
  await expectSent(sending);
  expect(readdirSync(destination).sort()).toEqual([...before, name].sort());
  expect(readFileSync(path.join(destination, name)).equals(content)).toBe(true);
});
