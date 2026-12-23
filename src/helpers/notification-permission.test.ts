import { describe, expect, test } from "bun:test";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import {
	type NotificationPermission,
	createNotificationPermissionController,
} from "~/helpers/notification-permission";

interface PendingAnswer {
	command: "read" | "request";
	answer: (permission: NotificationPermission) => void;
	fail: () => void;
}

/** A phone whose system answers only when the test says so. */
function phone({
	mobile = true,
	android = mobile,
	enabled = true as boolean | undefined,
	background = false,
	failSave = false,
} = {}) {
	const log: string[] = [];
	const pending: PendingAnswer[] = [];
	let saved = enabled;
	let savedBackground = background;
	const ask = (command: PendingAnswer["command"]) => {
		log.push(command);
		return new Promise<NotificationPermission>((resolve, reject) => {
			pending.push({ command, answer: resolve, fail: () => reject("no answer") });
		});
	};
	const controller = createNotificationPermissionController({
		isMobile: () => mobile,
		isAndroid: () => android,
		backgroundEnabled: () => savedBackground,
		saveBackground: async (next) => {
			log.push(`background ${next}`);
			if (failSave) throw "disk full";
			savedBackground = next;
		},
		notificationsEnabled: () => saved,
		saveNotifications: async (next) => {
			log.push(`save ${next}`);
			if (failSave) throw "disk full";
			saved = next;
		},
		getPermission: () => ask("read"),
		requestPermission: () => ask("request"),
	});
	const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
	return {
		controller,
		log,
		pending,
		settle,
		count: (command: string) => log.filter((entry) => entry === command).length,
		async answer(permission: NotificationPermission, index = 0) {
			pending.splice(index, 1)[0].answer(permission);
			await settle();
		},
		async fail() {
			pending.splice(0, 1)[0].fail();
			await settle();
		},
	};
}

describe("notification switch", () => {
	test("on a phone it is on only with the saved choice and the permission", async () => {
		for (const enabled of [true, false]) {
			for (const permission of ["granted", "denied", "prompt"] as const) {
				const app = phone({ enabled });
				void app.controller.refresh();
				await app.answer(permission);
				expect(app.controller.active()).toBe(enabled && permission === "granted");
			}
		}
	});

	test("on desktop it follows the saved choice and never reads the permission", async () => {
		const app = phone({ mobile: false, enabled: false });
		await app.controller.refresh();
		await app.controller.transferCompleted();
		expect(app.controller.active()).toBe(false);
		expect(await app.controller.change(true)).toBe("saved");
		await app.controller.transferCompleted();
		expect(app.controller.active()).toBe(true);
		expect(app.log).toEqual(["save true"]);
	});

	test("has no value while the settings load", () => {
		const unloaded = { enabled: undefined };
		// The default applies to a missing value only, so build both devices with an explicit one.
		for (const mobile of [true, false]) {
			const controller = createNotificationPermissionController({
				isMobile: () => mobile,
				isAndroid: () => mobile,
				notificationsEnabled: () => unloaded.enabled,
				backgroundEnabled: () => unloaded.enabled,
				saveBackground: async () => {},
				saveNotifications: async () => {},
				getPermission: async () => "granted",
				requestPermission: async () => "granted",
			});
			expect(controller.active()).toBeUndefined();
			expect(controller.backgroundActive()).toBeUndefined();
		}
	});

	test("turning it on saves the choice first and then asks for permission", async () => {
		const app = phone({ enabled: false });
		const change = app.controller.change(true);
		await app.settle();
		expect(app.log).toEqual(["save true", "request"]);
		expect(app.controller.active()).toBe(false);
		await app.answer("granted");
		expect(await change).toBe("saved");
		expect(app.controller.active()).toBe(true);
	});

	test("turning it on without permission reports it as blocked and stays off", async () => {
		for (const permission of ["denied", "prompt"] as const) {
			const app = phone({ enabled: false });
			const change = app.controller.change(true);
			await app.settle();
			await app.answer(permission);
			expect(await change).toBe("blocked");
			expect(app.controller.active()).toBe(false);
		}
	});

	test("turning it off does not ask for permission", async () => {
		const app = phone();
		expect(await app.controller.change(false)).toBe("saved");
		expect(app.log).toEqual(["save false"]);
	});

	test("a choice that was not saved does not ask for permission", async () => {
		const app = phone({ enabled: false, failSave: true });
		await expect(app.controller.change(true)).rejects.toBe("disk full");
		expect(app.log).toEqual(["save true"]);
		expect(app.controller.active()).toBe(false);
	});

	test("shows a permission changed outside the app after a new read", async () => {
		const app = phone();
		for (const permission of ["denied", "granted", "denied"] as const) {
			void app.controller.refresh();
			await app.answer(permission);
			expect(app.controller.active()).toBe(permission === "granted");
		}
	});

	test("a read that started before the request does not replace its answer", async () => {
		const app = phone();
		void app.controller.refresh();
		void app.controller.change(true);
		await app.settle();
		await app.answer("granted", 1);
		await app.answer("prompt");
		expect(app.controller.active()).toBe(true);
	});

	test("does not read the permission while the system shows its question", async () => {
		const app = phone();
		void app.controller.change(true);
		await app.settle();
		await app.controller.refresh();
		expect(app.count("read")).toBe(0);
		await app.answer("granted");
		void app.controller.refresh();
		expect(app.count("read")).toBe(1);
	});
});

describe("background switch", () => {
	test("on Android it is on only with the saved choice and the permission", async () => {
		for (const background of [true, false]) {
			for (const permission of ["granted", "denied", "prompt"] as const) {
				const app = phone({ background });
				expect(app.controller.backgroundActive()).toBe(false);
				void app.controller.refresh();
				await app.answer(permission);
				expect(app.controller.backgroundActive()).toBe(background && permission === "granted");
			}
		}
	});

	test("on Android it is saved without a question when the permission is granted", async () => {
		const app = phone();
		const change = app.controller.changeBackground(true);
		await app.answer("granted");
		expect(await change).toBe("saved");
		expect(app.log).toEqual(["read", "background true"]);
		expect(app.controller.backgroundActive()).toBe(true);
	});

	test("on Android it is saved only after the user allows notifications", async () => {
		for (const before of ["prompt", "denied"] as const) {
			const app = phone();
			const change = app.controller.changeBackground(true);
			await app.answer(before);
			expect(app.log).toEqual(["read", "request"]);
			await app.answer("granted");
			expect(await change).toBe("saved");
			expect(app.log).toEqual(["read", "request", "background true"]);
			expect(app.controller.backgroundActive()).toBe(true);
		}
	});

	test("on Android it stays off and unsaved when the user does not allow notifications", async () => {
		for (const permission of ["denied", "prompt"] as const) {
			const app = phone();
			const change = app.controller.changeBackground(true);
			await app.answer("prompt");
			await app.answer(permission);
			expect(await change).toBe("blocked");
			expect(app.log).toEqual(["read", "request"]);
			expect(app.controller.backgroundActive()).toBe(false);
		}
	});

	test("turning it off on Android does not read or ask for the permission", async () => {
		const app = phone({ background: true });
		expect(await app.controller.changeBackground(false)).toBe("saved");
		expect(app.log).toEqual(["background false"]);
	});

	test("on desktop it follows the saved choice and never reads the permission", async () => {
		const app = phone({ mobile: false });
		expect(await app.controller.changeBackground(true)).toBe("saved");
		expect(app.controller.backgroundActive()).toBe(true);
		expect(app.log).toEqual(["background true"]);
	});

	test("a choice that was not saved stays off", async () => {
		const app = phone({ mobile: false, failSave: true });
		await expect(app.controller.changeBackground(true)).rejects.toBe("disk full");
		expect(app.controller.backgroundActive()).toBe(false);
	});
});

describe("question after a transfer", () => {
	test("asks once each time the app opens", async () => {
		const app = phone();
		void app.controller.transferCompleted();
		await app.answer("prompt");
		expect(app.log).toEqual(["read", "request"]);
		await app.answer("prompt");
		await app.controller.transferCompleted();
		expect(app.log).toEqual(["read", "request"]);
	});

	test("does not ask when the permission has an answer", async () => {
		for (const permission of ["granted", "denied"] as const) {
			const app = phone();
			void app.controller.transferCompleted();
			await app.answer(permission);
			expect(app.log).toEqual(["read"]);
		}
	});

	test("does not ask when notifications are off, even if they go off during the read", async () => {
		const off = phone({ enabled: false });
		await off.controller.transferCompleted();
		expect(off.log).toEqual([]);

		const app = phone();
		void app.controller.transferCompleted();
		await app.controller.change(false);
		await app.answer("prompt");
		expect(app.count("request")).toBe(0);
	});

	test("reading the permission never asks for it", async () => {
		const app = phone();
		void app.controller.refresh();
		await app.answer("prompt");
		expect(app.log).toEqual(["read"]);
	});

	test("a failed read lets the next transfer ask", async () => {
		const app = phone();
		const { error } = console;
		console.error = () => {};
		try {
			void app.controller.transferCompleted();
			await app.fail();
		} finally {
			console.error = error;
		}
		void app.controller.transferCompleted();
		await app.answer("prompt");
		expect(app.count("request")).toBe(1);
	});

	test("a read when the app returns does not cancel the question", async () => {
		const app = phone();
		void app.controller.transferCompleted();
		void app.controller.refresh();
		await app.answer("prompt");
		expect(app.count("request")).toBe(1);
	});
});

propTest(
	"in any order of transfers, reads and answers, transfers ask at most once and the last answer wins",
	property(
		gen.array(gen.constantFrom("transfer", "foreground", "first", "last"), {
			minLength: 1,
			maxLength: 12,
		}),
		gen.constantFrom("granted", "denied", "prompt"),
		async (steps, answer) => {
			const app = phone();
			let answered = false;
			for (const step of steps) {
				if (step === "transfer") void app.controller.transferCompleted();
				else if (step === "foreground") void app.controller.refresh();
				else if (app.pending.length > 0) {
					const index = step === "first" ? 0 : app.pending.length - 1;
					const isRequest = app.pending[index].command === "request";
					// Reads that started before the request still say "prompt".
					await app.answer(isRequest ? answer : answered ? answer : "prompt", index);
					answered ||= isRequest;
				}
				await app.settle();
				expect(app.count("request")).toBeLessThanOrEqual(1);
				expect(app.controller.active()).toBe(answered && answer === "granted");
			}
		},
	),
);
