import { invoke } from "@tauri-apps/api/core";
import { platform } from "@tauri-apps/plugin-os";
import { createEffect, createResource, createSignal, onCleanup } from "solid-js";
import { isMobilePlatform } from "~/helpers/mobile-platform";
import { createSystemBars } from "~/helpers/system-bars";

export interface AppSettings {
  destination_dir: string;
  display_name: string | null;
  peer_order: string[];
  /** Whether closing the window keeps Dukto receiving. */
  run_in_background: boolean;
  notifications: boolean;
}

/** What closing the window does. `trayUnavailable` means that it quits despite the saved option. */
export type BackgroundStatus = "on" | "off" | "trayUnavailable";

export type ThemeMode = "light" | "dark" | "system";

const THEME_STORAGE_KEY = "dukto-theme";
const DARK_SYSTEM = "(prefers-color-scheme: dark)";

const [theme, setThemeSignal] = createSignal<ThemeMode>(
  (localStorage.getItem(THEME_STORAGE_KEY) as ThemeMode) || "system",
);

async function fetchSettings(): Promise<AppSettings> {
  return invoke<AppSettings>("get_settings");
}

const [settings, { refetch: refetchSettings, mutate: mutateSettings }] =
  createResource<AppSettings>(fetchSettings);

/** Only Android follows the system while the app is open: see `trackAndroidTheme`. */
const [systemIsDark, setSystemIsDark] = createSignal<boolean>();

function resolvedTheme(): "light" | "dark" {
  const selectedTheme = theme();
  if (selectedTheme === "system") {
    return (systemIsDark() ?? window.matchMedia(DARK_SYSTEM).matches) ? "dark" : "light";
  }
  return selectedTheme;
}

function setTheme(next: ThemeMode) {
  setThemeSignal(next);
  localStorage.setItem(THEME_STORAGE_KEY, next);
}

/**
 * On Android, follows the theme of the system while the app is open, and gives the theme of the page
 * to the system bars. Does nothing on other systems. Call it inside a component.
 */
export function trackAndroidTheme(): void {
  if (!isMobilePlatform() || platform() !== "android") return;
  const system = window.matchMedia(DARK_SYSTEM);
  const systemChanged = () => setSystemIsDark(system.matches);
  systemChanged();
  system.addEventListener("change", systemChanged);
  onCleanup(() => system.removeEventListener("change", systemChanged));

  const matchSystemBars = createSystemBars((next) =>
    invoke("set_system_bars_theme", { dark: next === "dark" }),
  );
  createEffect(() => void matchSystemBars(resolvedTheme()));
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

const [backgroundStatus, setBackgroundStatus] = createSignal<BackgroundStatus | null>(null);
let latestStatusRead = 0;

/** Asks a desktop what closing the window does now. A phone has no tray icon to lose. */
export async function refreshBackgroundStatus() {
  if (isMobilePlatform()) return;
  latestStatusRead += 1;
  const current = latestStatusRead;
  try {
    const status = await invoke<BackgroundStatus>("background_status");
    if (current === latestStatusRead) setBackgroundStatus(status);
  } catch (error) {
    console.error("Could not read what closing the window does", error);
  }
}

/** Whether the option is saved but has no effect, because the tray icon cannot be seen. */
export function trayUnavailable(): boolean {
  return settings()?.run_in_background === true && backgroundStatus() === "trayUnavailable";
}

/** Whether Dukto really keeps running, or `undefined` while the settings load. */
export function runsInBackground(): boolean | undefined {
  return trayUnavailable() ? false : settings()?.run_in_background;
}

export async function setRunInBackground(enabled: boolean) {
  try {
    await invoke("set_run_in_background", { enabled });
    mutateSettings((current) => (current ? { ...current, run_in_background: enabled } : current));
  } catch (error) {
    // The native side may have turned the option off.
    const saved = await fetchSettings().catch(() => null);
    if (saved) {
      mutateSettings((current) =>
        current ? { ...current, run_in_background: saved.run_in_background } : current,
      );
    }
    throw error;
  } finally {
    await refreshBackgroundStatus();
  }
}
