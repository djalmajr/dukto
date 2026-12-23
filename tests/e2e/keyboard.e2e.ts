import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect } from "e2e";
import { expectSent, failNextAnswer, pressTab, test } from "./fixtures.ts";

test.afterEach(async ({ app, tauri }) => {
	await tauri.invoke("set_notifications", { enabled: false });
	// The address keeps Settings open when the page starts over.
	await tauri.evalJs('history.replaceState(null, "", "/")');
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
	await expect(screen.getByRole("button", "Open destination folder")).toBeFocused();
	const name = `${randomUUID()}.bin`;
	const content = randomBytes(300 * 1024);
	const sending = send(name, content);
	const request = screen.getByRole("dialog", "Incoming transfer");
	const reject = request.getByRole("button", "Reject");
	const accept = request.getByRole("button", "Accept");

	await expect(request).toBeFocused({ timeout: 15_000 });
	const description = await tauri.evalJs(
		"document.getElementById(document.activeElement.getAttribute('aria-describedby'))?.textContent",
	);
	expect(description).toBe("1 item · 300.0 KB");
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
	await accept.press("Enter");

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

	await accept.press("Enter");

	await expect(request.getByRole("alert")).toContainText("Connection lost.");
	await expect(accept).toBeFocused();
	expect(readdirSync(destination)).toEqual(before);
	await request.getByRole("button", "Reject").press("Enter");
	await expect(request).toBeHidden();
});

test("use-settings-with-the-keyboard: Tab reaches every control and Enter on Close closes the dialog", async ({
	app,
	screen,
	tauri,
}) => {
	await app.open();
	const settingsButton = screen.getByRole("button", "Settings");
	await pressTab(tauri);
	await pressTab(tauri);
	await pressTab(tauri);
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
