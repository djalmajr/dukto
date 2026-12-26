import { expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";
import { test } from "./fixtures.ts";
import { onPhone, openPhone } from "./phone-page.ts";

type Tauri = TauriFixtures["tauri"];

const allow = "Allow notifications for Dukto in the system settings.";
const calls = (tauri: Tauri) => onPhone(tauri, "phone.calls");
const buttons = (tauri: Tauri, name: string) =>
  onPhone(tauri, `phone.button(${JSON.stringify(name)}).length`);
const press = (tauri: Tauri, name: string) =>
  onPhone(tauri, `(phone.button(${JSON.stringify(name)})[0].click(), true)`);
const shows = (tauri: Tauri, text: string) =>
  onPhone(tauri, `phone.text().includes(${JSON.stringify(text)})`);
const isOn = (tauri: Tauri, option: string) =>
  onPhone(tauri, `phone.option(${JSON.stringify(option)})?.checked`);

/** Tries to turn on an option that the system blocks. */
async function turnOnBlocked(tauri: Tauri, option: string) {
  await expect.poll(() => buttons(tauri, "Settings")).toBe(1);
  await press(tauri, "Settings");
  const name = JSON.stringify(option);
  await expect.poll(() => onPhone(tauri, `phone.option(${name})?.disabled`)).toBe(false);
  expect(await buttons(tauri, "Open settings")).toBe(0);
  await onPhone(tauri, `(phone.option(${name}).click(), true)`);
  await expect.poll(() => buttons(tauri, "Open settings")).toBe(1);
  expect(await shows(tauri, allow)).toBe(true);
  expect(await isOn(tauri, option)).toBe(false);
}

const leave = (tauri: Tauri) => onPhone(tauri, `(phone.show("hidden"), true)`);
const comeBack = (tauri: Tauri, permission: string) =>
  onPhone(tauri, `(phone.permission = ${JSON.stringify(permission)}, phone.show("visible"), true)`);

test.afterEach(async ({ app }) => {
  await app.clearState();
});

test("open-the-received-files: the header of a phone has the button and fits in 320 pixels", async ({
  app,
  tauri,
}) => {
  for (const platform of ["android", "ios"] as const) {
    await app.open();
    await openPhone(tauri, { platform, width: 320 });
    await expect.poll(() => shows(tauri, "The phone with a name")).toBe(true);
    const header = await onPhone(
      tauri,
      `(() => {
        const page = phone.button("Settings")[0].ownerDocument;
        const buttons = [...page.querySelectorAll("header button")];
        return {
          names: buttons.map((button) => button.getAttribute("aria-label")),
          sizes: buttons.map((button) => button.getBoundingClientRect().width),
          inside: buttons.every((button) => button.getBoundingClientRect().right <= 320),
          pageWidth: page.documentElement.scrollWidth,
          cut: [...page.querySelectorAll("header p")].map(
            (text) => text.scrollWidth > text.clientWidth && text.clientWidth > 60 &&
              page.defaultView.getComputedStyle(text).textOverflow,
          ),
        };
      })()`,
    );
    expect(header).toEqual({
      names: ["Open destination folder", "Add device over the internet", "Settings"],
      sizes: [44, 44, 44],
      inside: true,
      pageWidth: 320,
      cut: ["ellipsis", "ellipsis"],
    });
  }
});

test("open-the-received-files: on a phone, a double tap opens the folder once and a failure shows a message", async ({
  app,
  tauri,
}) => {
  const failed = "Could not open the destination folder.";
  await app.open();
  await openPhone(tauri, { platform: "android" });
  await expect.poll(() => buttons(tauri, "Open destination folder")).toBe(1);
  await press(tauri, "Open destination folder");
  await press(tauri, "Open destination folder");
  expect(await calls(tauri)).toEqual(["open_destination_directory"]);
  expect(await shows(tauri, failed)).toBe(false);

  await leave(tauri);
  await comeBack(tauri, "granted");
  await onPhone(tauri, `(phone.failing = "open_destination_directory", true)`);
  await press(tauri, "Open destination folder");
  await expect.poll(() => shows(tauri, failed)).toBe(true);
  await expect.poll(() => shows(tauri, failed), { timeout: 10_000 }).toBe(false);
  expect(await calls(tauri)).toHaveLength(2);
});

test("allow-notifications-on-a-phone: the button opens the system settings, and the switch follows the answer", async ({
  app,
  tauri,
}) => {
  await app.open();
  await openPhone(tauri, { platform: "ios", permission: "denied" });
  await turnOnBlocked(tauri, "Notifications");
  await press(tauri, "Open settings");
  await press(tauri, "Open settings");
  const opened = ["set_notifications true", "request_notification_permission"];
  expect(await calls(tauri)).toEqual([...opened, "open_notification_settings"]);

  await leave(tauri);
  await comeBack(tauri, "denied");
  expect(await isOn(tauri, "Notifications")).toBe(false);
  expect(await shows(tauri, allow)).toBe(true);

  await onPhone(tauri, `(phone.failing = "open_notification_settings", true)`);
  await press(tauri, "Open settings");
  await expect.poll(() => shows(tauri, "Could not complete the operation. Try again.")).toBe(true);
  expect(await buttons(tauri, "Open settings")).toBe(1);

  await leave(tauri);
  await comeBack(tauri, "granted");
  await expect.poll(() => isOn(tauri, "Notifications")).toBe(true);
  await expect.poll(() => buttons(tauri, "Open settings")).toBe(0);
});

test("receive-in-background-on-android: the option that was blocked goes on when the person returns with the permission", async ({
  app,
  tauri,
}) => {
  const option = "Receive in the background";
  await app.open();
  await openPhone(tauri, { platform: "android", permission: "denied" });
  await turnOnBlocked(tauri, option);
  expect(await calls(tauri)).toEqual(["request_notification_permission"]);
  await press(tauri, "Open settings");
  await leave(tauri);
  await comeBack(tauri, "denied");
  expect(await isOn(tauri, option)).toBe(false);
  expect(await shows(tauri, allow)).toBe(true);
  expect(await onPhone(tauri, "phone.settings.run_in_background")).toBe(false);

  await leave(tauri);
  await comeBack(tauri, "granted");
  await expect.poll(() => isOn(tauri, option)).toBe(true);
  expect(await onPhone(tauri, "phone.settings.run_in_background")).toBe(true);
  expect(await buttons(tauri, "Open settings")).toBe(0);
});

test("receive-in-background-on-android: with both options blocked, either button turns on both", async ({
  app,
  tauri,
}) => {
  const options = ["Notifications", "Receive in the background"];
  for (const position of [0, 1]) {
    await app.open();
    await openPhone(tauri, { platform: "android", permission: "denied" });
    await turnOnBlocked(tauri, options[0]);
    await onPhone(tauri, `(phone.option(${JSON.stringify(options[1])}).click(), true)`);
    await expect.poll(() => buttons(tauri, "Open settings")).toBe(2);
    await onPhone(tauri, `(phone.button("Open settings")[${position}].click(), true)`);
    await leave(tauri);
    await comeBack(tauri, "denied");
    for (const option of options) expect(await isOn(tauri, option)).toBe(false);
    expect(await buttons(tauri, "Open settings")).toBe(2);

    await leave(tauri);
    await comeBack(tauri, "granted");
    for (const option of options) await expect.poll(() => isOn(tauri, option)).toBe(true);
    expect(await onPhone(tauri, "phone.settings.run_in_background")).toBe(true);
    expect(await buttons(tauri, "Open settings")).toBe(0);
  }
});

test("receive-in-background-on-android: closing Settings, or not using the button, leaves the option off", async ({
  app,
  tauri,
}) => {
  const option = "Receive in the background";
  for (const usesButton of [true, false]) {
    await app.open();
    await openPhone(tauri, { platform: "android", permission: "denied" });
    await turnOnBlocked(tauri, option);
    if (usesButton) {
      await press(tauri, "Open settings");
      await press(tauri, "Close");
      await expect
        .poll(() => onPhone(tauri, `phone.option("Notifications") === undefined`))
        .toBe(true);
    }
    await leave(tauri);
    await comeBack(tauri, "granted");
    if (usesButton) await press(tauri, "Settings");
    // The permission has been read: the message and the button are gone.
    await expect
      .poll(() => onPhone(tauri, `phone.option(${JSON.stringify(option)})?.disabled`))
      .toBe(false);
    await expect.poll(() => buttons(tauri, "Open settings")).toBe(0);
    expect(await isOn(tauri, option)).toBe(false);
    expect(await onPhone(tauri, "phone.settings.run_in_background")).toBe(false);
  }
});
