import { afterEach, test as base, expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";

const test = base.extend<TauriFixtures>();

// One app serves the whole run, so each test leaves it as it was.
test.afterEach(async ({ app, tauri }) => {
	await tauri.invoke("set_notifications", { enabled: false });
	// The address keeps Settings open when the page starts over.
	await tauri.evalJs('history.replaceState(null, "", "/")');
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
