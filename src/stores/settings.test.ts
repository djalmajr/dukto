import { afterAll, afterEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

type Store = typeof import("~/stores/settings");

// Bun picks the server build of Solid, which has no effects. The app runs this one.
const solid = await import("solid-js/dist/solid.js");
mock.module("solid-js", () => solid);

const replaced = ["window", "localStorage", "matchMedia", "__TAURI_OS_PLUGIN_INTERNALS__"] as const;
const originals = replaced.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

const system = Object.assign(new EventTarget(), { matches: false });
let bars: unknown[] = [];
let trial = 0;
let close: (() => void) | undefined;

const settle = () => Bun.sleep(5);
const changeSystem = async (dark: boolean) => {
  system.matches = dark;
  system.dispatchEvent(new Event("change"));
  await settle();
};

/** The real store and the real Tauri client, with the native side replaced at the IPC boundary. */
async function open(platform: string, saved: string | null, systemDark: boolean): Promise<Store> {
  system.matches = systemDark;
  bars = [];
  define("window", globalThis);
  define("localStorage", { getItem: () => saved, setItem: () => {} });
  define("matchMedia", () => system);
  define("__TAURI_OS_PLUGIN_INTERNALS__", { platform });
  mockIPC((command, args) => {
    if (command === "set_system_bars_theme") bars.push(args);
    return null;
  });
  trial += 1;
  // The query loads a separate store, as when the app opens again.
  const isolated = `~/stores/settings?trial=${trial}`;
  const store: Store = await import(isolated);
  solid.createRoot((dispose: () => void) => {
    close = dispose;
    store.trackAndroidTheme();
  });
  await settle();
  return store;
}

afterEach(() => {
  close?.();
  close = undefined;
  clearMocks();
});

afterAll(() => {
  replaced.forEach((name, index) => {
    const original = originals[index];
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
  mock.restore();
});

test("on Android, the bars get the theme that the page shows, not the one of the system", async () => {
  await open("android", "dark", false);
  expect(bars).toEqual([{ dark: true }]);
  close?.();
  await open("android", "light", true);
  expect(bars).toEqual([{ dark: false }]);
});

test("on Android, a choice in Settings changes the bars at once", async () => {
  const store = await open("android", null, false);
  expect(bars).toEqual([{ dark: false }]);
  store.setTheme("dark");
  await settle();
  store.setTheme("system");
  await settle();
  expect(bars).toEqual([{ dark: false }, { dark: true }, { dark: false }]);
});

test("on Android, the page and the bars follow the system only with the system theme", async () => {
  const store = await open("android", "system", false);
  await changeSystem(true);
  expect(store.resolvedTheme()).toBe("dark");
  expect(bars).toEqual([{ dark: false }, { dark: true }]);

  store.setTheme("light");
  await settle();
  await changeSystem(false);
  await changeSystem(true);
  expect(store.resolvedTheme()).toBe("light");
  expect(bars).toEqual([{ dark: false }, { dark: true }, { dark: false }]);
});

test("iPhone and desktop never call the bars and keep their theme until it is chosen again", async () => {
  for (const platform of ["ios", "macos", "windows", "linux"]) {
    const store = await open(platform, "system", false);
    let shown = "";
    solid.createRoot(() => {
      solid.createEffect(() => {
        shown = store.resolvedTheme();
      });
    });
    await changeSystem(true);
    expect(shown).toBe("light");
    store.setTheme("dark");
    await settle();
    expect(shown).toBe("dark");
    expect(bars).toEqual([]);
    close?.();
  }
});

test("the window tracks the theme from the start", () => {
  const source = readFileSync(new URL("../routes/__root.tsx", import.meta.url), "utf8");
  // Git can write the lines with another end on Windows.
  const root = source.replaceAll("\r\n", "\n");
  // Mutation captured: without this call, nothing tells the theme to the bars.
  expect(root).toMatch(/function RootLayout\(\) \{[\s\S]*\n {2}trackAndroidTheme\(\);\n/);
});
