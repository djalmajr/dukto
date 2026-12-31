import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "e2e";
import { test } from "./fixtures.ts";

// One app serves the whole run, so each test leaves it as it was.
test.afterEach(async ({ app, tauri }) => {
  await tauri.invoke("set_notifications", { enabled: false });
  await tauri.invoke("set_run_in_background", { enabled: false });
  await app.clearState();
});

test("change-the-device-name: an empty name is refused with a message", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  const before = await tauri.invoke("get_device_info");
  await screen.getByRole("button", "Settings").tap();
  const settings = screen.getByRole("dialog", "Settings");
  const name = settings.getByRole("textbox").first();
  await expect(name).not.toHaveValue("");

  await name.fill("");
  await name.press("Enter");

  await expect(settings.getByText("Enter a user name.")).toBeVisible();
  expect(await tauri.invoke("get_device_info")).toEqual(before);
});

test("change-the-device-name: the message follows the language and leaves when a name is typed", async ({
  app,
  screen,
}) => {
  await app.open();
  await screen.getByRole("button", "Settings").tap();
  const name = screen.getByRole("dialog").getByRole("textbox").first();
  await expect(name).not.toHaveValue("");
  await name.fill("");
  await name.press("Enter");
  await expect(screen.getByText("Enter a user name.")).toBeVisible();

  await screen.getByRole("tab", "Português").tap();
  const message = screen.getByText("Informe um nome de usuário.");
  await expect(message).toBeVisible();

  await name.fill("Living room");
  await expect(message).toBeHidden();
});

test("change-the-destination-folder: a long path shows the name of the folder", async ({
  app,
  destination,
  screen,
  tauri,
}) => {
  await app.open();
  await screen.getByRole("button", "Settings").tap();
  await expect(screen.getByRole("dialog", "Settings")).toBeVisible();

  const field = () =>
    tauri.evalJs(`(() => {
      const field = document.querySelector("[role=dialog] input[disabled]");
      const hidden = field.scrollWidth - field.clientWidth;
      return { title: field.title, long: hidden > 0, atEnd: Math.abs(hidden - field.scrollLeft) <= 1 };
    })()`);
  await expect.poll(field).toEqual({ title: destination, long: true, atEnd: true });
});

test("change-the-device-name: text that is being typed is not lost when another setting changes", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  await screen.getByRole("button", "Settings").tap();
  const settings = screen.getByRole("dialog", "Settings");
  const name = settings.getByRole("textbox").first();
  await expect(name).not.toHaveValue("");
  await name.fill("Not saved yet");

  const notifications = settings.getByRole("switch", "Notifications");
  await expect(notifications).not.toBeChecked();
  await notifications.tap();

  await expect(notifications).toBeChecked();
  await expect(name).toHaveValue("Not saved yet");
  expect(await tauri.invoke("get_settings")).toMatchObject({ notifications: true });
});

test("change-the-look-and-language: the texts and the declared language of the page follow the choice", async ({
  app,
  screen,
  tauri,
}) => {
  const pageLanguage = () => tauri.evalJs("document.documentElement.lang");
  await app.open();
  await screen.getByRole("button", "Settings").tap();
  expect(await pageLanguage()).toBe("en");

  await screen.getByRole("tab", "Português").tap();
  await expect(screen.getByRole("dialog", "Configurações")).toBeVisible();
  expect(await pageLanguage()).toBe("pt-BR");

  await screen.getByRole("tab", "English").tap();
  await expect(screen.getByRole("dialog", "Settings")).toBeVisible();
  expect(await pageLanguage()).toBe("en");
});

test("turn-notifications-on-and-off: the choice is saved and shown again after a reload", async ({
  app,
  destination,
  screen,
}) => {
  await app.open();
  await screen.getByRole("button", "Settings").tap();
  const option = screen.getByRole("dialog", "Settings").getByRole("switch", "Notifications");
  await expect(option).not.toBeChecked();

  await option.tap();
  await expect(option).toBeChecked();
  expect(savedSettings(destination)).toMatchObject({ notifications: true });
  await app.restart();
  await screen.getByRole("button", "Settings").tap();
  await expect(option).toBeChecked();

  await option.tap();
  await expect(option).not.toBeChecked();
  expect(savedSettings(destination)).toMatchObject({ notifications: false });
  await app.restart();
  await screen.getByRole("button", "Settings").tap();
  await expect(option).toBeVisible();
  await expect(option).not.toBeChecked();
});

test("turn-background-receiving-on-and-off: the choice is saved and shown again after a reload", async ({
  app,
  destination,
  screen,
}) => {
  await app.open();
  await screen.getByRole("button", "Settings").tap();
  const option = screen
    .getByRole("dialog", "Settings")
    .getByRole("switch", "Keep receiving when the window is closed");
  await expect(option).not.toBeChecked();

  await option.tap();
  await expect(option).toBeChecked();
  expect(savedSettings(destination)).toMatchObject({ run_in_background: true });
  await app.restart();
  await screen.getByRole("button", "Settings").tap();
  await expect(option).toBeChecked();

  await option.tap();
  await expect(option).not.toBeChecked();
  expect(savedSettings(destination)).toMatchObject({ run_in_background: false });
  await app.restart();
  await screen.getByRole("button", "Settings").tap();
  await expect(option).toBeVisible();
  await expect(option).not.toBeChecked();
});

/** What the app will read the next time it starts. */
function savedSettings(destination: string) {
  // `e2e.config.ts` puts both in the folder of the run.
  return JSON.parse(readFileSync(path.join(destination, "../settings.json"), "utf8"));
}

test("window-buttons: a dialog never goes under the buttons that macOS draws above the page", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  const titleBar = process.platform === "darwin" ? 45 : 0;
  try {
    await screen.getByRole("button", "Settings").tap();
    await expect(screen.getByRole("dialog", "Settings")).toBeVisible();
    for (const height of [600, 360]) {
      await tauri.resize(480, height);
      await expect
        .poll(() =>
          tauri.evalJs(`(() => {
            const { top, bottom } = document.querySelector("[role=dialog]").getBoundingClientRect();
            return innerHeight === ${height} && top >= ${titleBar} && bottom <= innerHeight;
          })()`),
        )
        .toBe(true);
    }
  } finally {
    await tauri.resize(600, 600);
  }
});
