import { createSignal } from "solid-js";

export type NotificationPermission = "granted" | "denied" | "prompt";

export interface NotificationPermissionDependencies {
	isMobile: () => boolean;
	/** Android shows that Dukto is receiving in the background only through a notification. */
	isAndroid: () => boolean;
	/** The saved choice, or `undefined` while the settings load. */
	notificationsEnabled: () => boolean | undefined;
	saveNotifications: (enabled: boolean) => Promise<void>;
	/** The saved choice, or `undefined` while the settings load. */
	backgroundEnabled: () => boolean | undefined;
	saveBackground: (enabled: boolean) => Promise<void>;
	getPermission: () => Promise<NotificationPermission>;
	requestPermission: () => Promise<NotificationPermission>;
}

export type NotificationChange = "saved" | "blocked";

export interface NotificationPermissionController {
	/** Whether the last known answer of the system allows notifications. */
	allowed: () => boolean;
	/** What the background switch shows, or `undefined` while the settings load. */
	backgroundActive: () => boolean | undefined;
	/** Saves the choice. On Android it stays off, as `blocked`, without the permission. */
	changeBackground: (enabled: boolean) => Promise<NotificationChange>;
	/** What the notification switch shows, or `undefined` while the settings load. */
	active: () => boolean | undefined;
	/** Saves the choice. Resolves to `blocked` when the system does not allow notifications. */
	change: (enabled: boolean) => Promise<NotificationChange>;
	/** Reads the permission again, because the user can change it outside the app. */
	refresh: () => Promise<void>;
	/** Asks for permission after a transfer, at most once each time the app opens. */
	transferCompleted: () => Promise<void>;
}

/** Only phones ask for permission. On desktop the saved choices are the whole state. */
export function createNotificationPermissionController(
	dependencies: NotificationPermissionDependencies,
): NotificationPermissionController {
	const [permission, setPermission] = createSignal<NotificationPermission | null>(null);
	let asked = false;
	let requesting = false;
	let latestRead = 0;

	const read = async (): Promise<NotificationPermission | null> => {
		// The answer to a request is newer than anything read while the system shows its dialog.
		if (requesting) return null;
		latestRead += 1;
		const current = latestRead;
		const result = await dependencies.getPermission();
		if (current === latestRead) setPermission(result);
		return result;
	};

	const request = async () => {
		asked = true;
		requesting = true;
		latestRead += 1;
		try {
			const result = await dependencies.requestPermission();
			setPermission(result);
			return result;
		} finally {
			requesting = false;
		}
	};

	const allowed = () => permission() === "granted";

	return {
		allowed,
		backgroundActive: () => {
			const enabled = dependencies.backgroundEnabled();
			if (enabled === undefined || !dependencies.isAndroid()) return enabled;
			return enabled && allowed();
		},
		changeBackground: async (enabled) => {
			if (enabled && dependencies.isAndroid()) {
				const current = await read();
				if (current !== "granted" && (await request()) !== "granted") return "blocked";
			}
			await dependencies.saveBackground(enabled);
			return "saved";
		},
		active: () => {
			const enabled = dependencies.notificationsEnabled();
			if (enabled === undefined || !dependencies.isMobile()) return enabled;
			return enabled && allowed();
		},
		change: async (enabled) => {
			await dependencies.saveNotifications(enabled);
			if (!enabled || !dependencies.isMobile()) return "saved";
			return (await request()) === "granted" ? "saved" : "blocked";
		},
		refresh: async () => {
			if (!dependencies.isMobile()) return;
			try {
				await read();
			} catch (error) {
				console.error("Could not read the notification permission", error);
			}
		},
		transferCompleted: async () => {
			if (asked || !dependencies.isMobile() || !dependencies.notificationsEnabled()) return;
			try {
				const current = await read();
				// Another transfer or the settings screen may have asked during the read.
				if (current !== "prompt" || asked || !dependencies.notificationsEnabled()) return;
				await request();
			} catch (error) {
				console.error("Could not ask for the notification permission", error);
			}
		},
	};
}
