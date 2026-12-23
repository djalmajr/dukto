import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

type Store = typeof import("~/stores/notification-permission");
type SettingsStore = typeof import("~/stores/settings");

// Bun picks the server build of Solid, which has no resources outside a render. The app runs this one.
const solid = await import("solid-js/dist/solid.js");
mock.module("solid-js", () => solid);

const replaced = ["window", "document", "localStorage", "__TAURI_OS_PLUGIN_INTERNALS__"] as const;
const originals = replaced.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
const define = (name: string, value: unknown) =>
	Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
let calls: string[] = [];
let permission = "prompt";
let failing: string | null = null;
let trial = 0;
let stop: (() => void) | undefined;

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

/** The real stores and the real Tauri client, with the native side replaced at the IPC boundary. */
async function open(platform: string): Promise<Store & { settings: SettingsStore }> {
	define("__TAURI_OS_PLUGIN_INTERNALS__", { platform });
	const settings: SettingsStore = await import("~/stores/settings");
	await settle();
	trial += 1;
	// The query loads a separate store, as when the app opens again.
	const isolated = `~/stores/notification-permission?trial=${trial}`;
	const store: Store = await import(isolated);
	await settings.setNotifications(true);
	await settings.setRunInBackground(false);
	calls = [];
	stop = store.trackNotificationPermission();
	await settle();
	return { ...store, settings };
}

beforeEach(() => {
	stop?.();
	stop = undefined;
	permission = "prompt";
	failing = null;
	page.visibilityState = "visible";
	define("window", globalThis);
	define("document", page);
	define("localStorage", { getItem: () => null, setItem: () => {} });
	mockIPC(
		(command, args) => {
			calls.push(args && "enabled" in args ? `${command} ${args.enabled}` : command);
			if (command === failing) throw "tray unavailable";
			if (command === "get_settings") {
				return {
					destination_dir: "/tmp",
					display_name: null,
					peer_order: [],
					run_in_background: false,
					notifications: true,
				};
			}
			if (command.endsWith("notification_permission")) return permission;
			return null;
		},
		{ shouldMockEvents: true },
	);
});

afterAll(() => {
	stop?.();
	clearMocks();
	replaced.forEach((name, index) => {
		const original = originals[index];
		if (original) Object.defineProperty(globalThis, name, original);
		else Reflect.deleteProperty(globalThis, name);
	});
});

test("a phone asks after the first sent or received transfer, and not when it opens", async () => {
	for (const event of ["transfer:send-complete", "transfer:complete"]) {
		await open("android");
		expect(calls).toEqual([]);
		await emit(event, { transfer_id: "one" });
		await settle();
		expect(calls).toEqual(["notification_permission", "request_notification_permission"]);
		await emit(event, { transfer_id: "two" });
		await settle();
		expect(calls).toHaveLength(2);
		stop?.();
		stop = undefined;
	}
});

test("a transfer that did not complete does not ask", async () => {
	await open("ios");
	for (const event of ["transfer:send-error", "transfer:receive-error", "transfer:progress"]) {
		await emit(event, { transfer_id: "one" });
	}
	await settle();
	expect(calls).toEqual([]);
});

test("a phone reads the permission when the app returns to the foreground", async () => {
	const { notificationPermission } = await open("ios");
	page.visibilityState = "hidden";
	page.dispatchEvent(new Event("visibilitychange"));
	await settle();
	expect(calls).toEqual([]);
	permission = "granted";
	page.visibilityState = "visible";
	page.dispatchEvent(new Event("visibilitychange"));
	await settle();
	expect(calls).toEqual(["notification_permission"]);
	expect(notificationPermission.active()).toBe(true);
	stop?.();
	page.dispatchEvent(new Event("visibilitychange"));
	await settle();
	expect(calls).toHaveLength(1);
});

test("a transfer that ends while the page is hidden asks once when it is visible again", async () => {
	await open("android");
	page.visibilityState = "hidden";
	page.dispatchEvent(new Event("visibilitychange"));
	await emit("transfer:complete", { transfer_id: "one" });
	await emit("transfer:send-complete", { transfer_id: "two" });
	await settle();
	expect(calls).toEqual([]);
	page.visibilityState = "visible";
	page.dispatchEvent(new Event("visibilitychange"));
	await settle();
	expect(calls).toEqual(["notification_permission", "request_notification_permission"]);
	page.dispatchEvent(new Event("visibilitychange"));
	await settle();
	expect(calls.slice(2)).toEqual(["notification_permission"]);
});

test("desktop never reads or asks for the permission", async () => {
	for (const platform of ["macos", "windows", "linux"]) {
		const { notificationPermission } = await open(platform);
		await emit("transfer:complete", { transfer_id: "one" });
		page.dispatchEvent(new Event("visibilitychange"));
		await notificationPermission.refresh();
		await notificationPermission.change(false);
		await settle();
		expect(calls).toEqual(["set_notifications false"]);
		expect(notificationPermission.active()).toBe(false);
	}
});

test("Android saves the background choice only with the permission", async () => {
	const { notificationPermission } = await open("android");
	permission = "denied";
	expect(await notificationPermission.changeBackground(true)).toBe("blocked");
	expect(calls).toEqual(["notification_permission", "request_notification_permission"]);
	expect(notificationPermission.backgroundActive()).toBe(false);
	permission = "granted";
	expect(await notificationPermission.changeBackground(true)).toBe("saved");
	expect(calls.slice(2)).toEqual(["notification_permission", "set_run_in_background true"]);
	expect(notificationPermission.backgroundActive()).toBe(true);
});

test("the background choice changes only after the native side accepts it", async () => {
	const { settings } = await open("macos");
	failing = "set_run_in_background";
	await expect(settings.setRunInBackground(true)).rejects.toBe("tray unavailable");
	expect(settings.settings()?.run_in_background).toBe(false);
	failing = null;
	await settings.setRunInBackground(true);
	expect(settings.settings()?.run_in_background).toBe(true);
	expect(calls).toEqual(["set_run_in_background true", "set_run_in_background true"]);
	await settings.setRunInBackground(false);
	expect(settings.settings()?.run_in_background).toBe(false);
});
