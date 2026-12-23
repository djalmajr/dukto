import { invoke } from "@tauri-apps/api/core";
import { createResource, createSignal } from "solid-js";

export interface AppSettings {
	destination_dir: string;
	display_name: string | null;
	peer_order: string[];
	/** Whether closing the window keeps Dukto receiving. */
	run_in_background: boolean;
	notifications: boolean;
}

export type ThemeMode = "light" | "dark" | "system";

const THEME_STORAGE_KEY = "dukto-theme";

const [theme, setThemeSignal] = createSignal<ThemeMode>(
	(localStorage.getItem(THEME_STORAGE_KEY) as ThemeMode) || "system",
);

async function fetchSettings(): Promise<AppSettings> {
	return invoke<AppSettings>("get_settings");
}

const [settings, { refetch: refetchSettings, mutate: mutateSettings }] =
	createResource<AppSettings>(fetchSettings);

function resolvedTheme(): "light" | "dark" {
	const selectedTheme = theme();
	if (selectedTheme === "system") {
		return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
	}
	return selectedTheme;
}

function setTheme(next: ThemeMode) {
	setThemeSignal(next);
	localStorage.setItem(THEME_STORAGE_KEY, next);
}

async function setDestinationDir(path: string) {
	await invoke("set_destination_dir", { path });
	refetchSettings();
}

function updateDisplayName(displayName: string) {
	mutateSettings((current) => (current ? { ...current, display_name: displayName } : current));
}

export { settings, theme, resolvedTheme, setTheme, setDestinationDir, updateDisplayName };

export async function savePeerOrder(order: string[]) {
	await invoke("set_peer_order", { order });
	mutateSettings((current) => (current ? { ...current, peer_order: order } : current));
}

export async function setNotifications(enabled: boolean) {
	await invoke("set_notifications", { enabled });
	mutateSettings((current) => (current ? { ...current, notifications: enabled } : current));
}

export async function setRunInBackground(enabled: boolean) {
	await invoke("set_run_in_background", { enabled });
	mutateSettings((current) => (current ? { ...current, run_in_background: enabled } : current));
}
