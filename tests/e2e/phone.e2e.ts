import { expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";
import { test } from "./fixtures.ts";
import { onPhone, openPhone } from "./phone-page.ts";

type Tauri = TauriFixtures["tauri"];

const allow = "Allow notifications for Dukto in the system settings.";
const refused = {
  title: "Allow access to the local network",
  hint: "iOS is keeping Dukto from finding devices. Turn on Local Network in Settings.",
};
const nearby = {
  device_id: "nearby-peer",
  display_name: "Nearby device",
  hostname: "nearby",
  platform: "linux",
  addresses: ["192.168.0.250"],
  port: 4242,
  protocol_version: "0.2",
};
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

test("change-the-device-name: the button that closes a sheet has the size of the other phone buttons", async ({
  app,
  tauri,
}) => {
  for (const platform of ["android", "ios"] as const) {
    for (const opener of ["Settings", "Add device over the internet"]) {
      await app.open();
      await openPhone(tauri, { platform, width: 320 });
      await expect.poll(() => buttons(tauri, opener)).toBe(1);
      await press(tauri, opener);
      await expect.poll(() => buttons(tauri, "Close")).toBe(1);
      const close = await onPhone(
        tauri,
        `(() => {
          const button = phone.button("Close")[0];
          const page = button.ownerDocument;
          const width = (element) => page.defaultView.getComputedStyle(element).width;
          const box = button.getBoundingClientRect();
          const covers = [...page.querySelectorAll("[role=dialog] h2, [role=dialog] h2 + p")]
            .flatMap((text) => {
              const range = page.createRange();
              range.selectNodeContents(text);
              return [...range.getClientRects()];
            })
            .some((line) => line.right > box.left && line.bottom > box.top && line.top < box.bottom);
          return { button: width(button), icon: width(button.querySelector("svg")), covers };
        })()`,
      );
      expect(close).toEqual({ button: "44px", icon: "28px", covers: false });
    }
  }
});

test("change-the-device-name: a sheet closes at once, even before the phone draws it", async ({
  app,
  tauri,
}) => {
  for (const opener of ["Settings", "Add device over the internet"]) {
    await app.open();
    await openPhone(tauri, { platform: "android" });
    await expect.poll(() => buttons(tauri, opener)).toBe(1);
    // As in a page that is not being drawn: the sheet is there, and its animation does not start.
    await onPhone(
      tauri,
      `(() => {
        const page = phone.button(${JSON.stringify(opener)})[0].ownerDocument;
        const style = page.createElement("style");
        style.textContent = "[role=dialog] { animation-delay: 3600s !important; }";
        page.head.append(style);
        return true;
      })()`,
    );
    await press(tauri, opener);
    await expect.poll(() => buttons(tauri, "Close")).toBe(1);
    await press(tauri, "Close");
    await expect.poll(() => buttons(tauri, "Close")).toBe(0);
  }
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

test("open-the-received-files: on a phone, a message appears just below the header, with or without a sheet", async ({
  app,
  tauri,
}) => {
  const failed = "Could not complete the operation. Try again.";
  /** The distance from the header to the message, which cannot reach the sides of the screen. */
  const message = () =>
    onPhone(
      tauri,
      `(() => {
        const page = phone.button("Settings")[0]?.ownerDocument;
        const shown = page?.querySelector("[data-live-announcer] output");
        if (!shown) return null;
        const { top, left, right } = shown.getBoundingClientRect();
        const { bottom } = page.querySelector("header").getBoundingClientRect();
        return { gap: top - bottom, inside: left >= 16 && right <= 304 };
      })()`,
    );
  for (const platform of ["android", "ios"] as const) {
    await app.open();
    await openPhone(tauri, { platform, width: 320 });
    await expect.poll(() => buttons(tauri, "Add device over the internet")).toBe(1);
    await onPhone(tauri, `(phone.failing = "open_destination_directory", true)`);
    await press(tauri, "Open destination folder");
    await expect.poll(message).toEqual({ gap: 12, inside: true });
    await expect.poll(message, { timeout: 10_000 }).toBe(null);

    await onPhone(tauri, `(phone.failing = "create_internet_invite", true)`);
    await press(tauri, "Add device over the internet");
    await expect.poll(() => buttons(tauri, "Create invite")).toBe(1);
    await press(tauri, "Create invite");
    await expect.poll(() => shows(tauri, failed)).toBe(true);
    expect(await message()).toEqual({ gap: 12, inside: true });
  }
});

test("open-the-received-files: on a phone, a double tap on Open folder of a box opens it once, and the box says when it fails", async ({
  app,
  tauri,
}) => {
  const failed = "Could not open the destination folder.";
  const inBox = (text: string) =>
    onPhone(tauri, `phone.box("one")?.innerText.includes(${JSON.stringify(text)})`);
  const emit = (event: string, payload: unknown) =>
    onPhone(tauri, `(phone.emit(${JSON.stringify(event)}, ${JSON.stringify(payload)}), true)`);
  for (const platform of ["android", "ios"] as const) {
    await app.open();
    await openPhone(tauri, { platform });
    await expect.poll(() => buttons(tauri, "Settings")).toBe(1);
    await emit("peer:found", nearby);
    await emit("transfer:incoming", {
      transfer_id: "one",
      sender_device_id: nearby.device_id,
      sender: nearby,
      item_count: 1,
      total_size: 10,
    });
    await emit("transfer:accepted", "one");
    await emit("transfer:progress", {
      transfer_id: "one",
      bytes_sent: 0,
      bytes_total: 10,
      speed_bps: 10,
      percent: 0,
      items: [{ item_id: "photo", name: "beach.jpg", kind: "File", size_bytes: 10, item_count: 1 }],
    });
    await emit("transfer:complete", { transfer_id: "one", items_received: 1, bytes_received: 10 });
    await expect.poll(() => buttons(tauri, "Open folder")).toBe(1);

    await press(tauri, "Open folder");
    await press(tauri, "Open folder");
    expect(await calls(tauri)).toEqual(["open_destination_directory"]);
    expect(await inBox(failed)).toBe(false);

    await leave(tauri);
    await comeBack(tauri, "granted");
    await onPhone(tauri, `(phone.failing = "open_destination_directory", true)`);
    await press(tauri, "Open folder");
    await expect.poll(() => inBox(failed)).toBe(true);
    expect(await calls(tauri)).toHaveLength(2);
  }
});

test("find-nearby-device: an iPhone that refuses the local network says so and opens the settings of Dukto once", async ({
  app,
  tauri,
}) => {
  await app.open();
  await openPhone(tauri, { platform: "ios", localNetworkDenied: true });
  await expect.poll(() => shows(tauri, refused.title)).toBe(true);
  expect(await shows(tauri, refused.hint)).toBe(true);
  expect(await shows(tauri, "No devices found")).toBe(false);
  await press(tauri, "Open settings");
  await press(tauri, "Open settings");
  expect(await calls(tauri)).toEqual(["open_app_settings"]);

  const failed = "Could not complete the operation. Try again.";
  expect(await shows(tauri, failed)).toBe(false);
  await leave(tauri);
  await comeBack(tauri, "granted");
  await onPhone(tauri, `(phone.failing = "open_app_settings", true)`);
  await press(tauri, "Open settings");
  await expect.poll(() => shows(tauri, failed)).toBe(true);
  await onPhone(tauri, `(phone.failing = "", true)`);
  await press(tauri, "Open settings");
  await expect.poll(() => shows(tauri, failed)).toBe(false);

  // The person turned on Local Network and came back.
  await onPhone(tauri, `(phone.emit("local-network:denied", false), true)`);
  await expect.poll(() => shows(tauri, "No devices found")).toBe(true);
  expect(await shows(tauri, refused.title)).toBe(false);
  expect(await buttons(tauri, "Open settings")).toBe(0);
  await onPhone(tauri, `(phone.emit("peer:found", ${JSON.stringify(nearby)}), true)`);
  await expect.poll(() => shows(tauri, nearby.display_name)).toBe(true);
});

test("find-nearby-device: the message about the local network only takes the place of an empty list", async ({
  app,
  tauri,
}) => {
  const emit = (event: string, payload: unknown) =>
    onPhone(tauri, `(phone.emit(${JSON.stringify(event)}, ${JSON.stringify(payload)}), true)`);
  await app.open();
  await openPhone(tauri, { platform: "ios" });
  await expect.poll(() => shows(tauri, "No devices found")).toBe(true);
  await emit("local-network:denied", true);
  await expect.poll(() => shows(tauri, refused.title)).toBe(true);

  await emit("peer:found", nearby);
  await expect.poll(() => shows(tauri, nearby.display_name)).toBe(true);
  expect(await shows(tauri, refused.title)).toBe(false);
  await emit("peer:removed", `${nearby.device_id}._dukto._tcp.local.`);
  await expect.poll(() => shows(tauri, refused.title)).toBe(true);

  // A device that comes by invitation does not need the local network.
  await emit("deep-link://new-url", ["dukto://connect#invitation"]);
  await expect.poll(() => shows(tauri, "Internet device")).toBe(true);
  expect(await shows(tauri, refused.title)).toBe(false);
});

test("find-nearby-device: no other system shows the message about the local network", async ({
  app,
  tauri,
}) => {
  await app.open();
  await openPhone(tauri, { platform: "android", localNetworkDenied: true });
  await expect.poll(() => shows(tauri, "No devices found")).toBe(true);
  await onPhone(tauri, `(phone.emit("local-network:denied", true), true)`);
  expect(await shows(tauri, refused.title)).toBe(false);
  expect(await buttons(tauri, "Open settings")).toBe(0);
});

test("find-nearby-device: the message about the local network fits in a small iPhone", async ({
  app,
  tauri,
}) => {
  for (const width of [320, 375]) {
    await app.open();
    await openPhone(tauri, { platform: "ios", localNetworkDenied: true, width });
    await expect.poll(() => buttons(tauri, "Open settings")).toBe(1);
    const layout = await onPhone(
      tauri,
      `(() => {
        const button = phone.button("Open settings")[0];
        const { left, right, height } = button.getBoundingClientRect();
        const { scrollWidth } = button.ownerDocument.documentElement;
        return { inside: left >= 0 && right <= ${width}, tall: height >= 44, scrollWidth };
      })()`,
    );
    expect(layout).toEqual({ inside: true, tall: true, scrollWidth: width });
  }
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
