import { afterAll, beforeEach, expect, mock, test } from "bun:test";

let checks = 0;
let platformName = "macos";

mock.module("@tauri-apps/api/app", () => ({ getVersion: async () => "0.4.0" }));
mock.module("@tauri-apps/plugin-os", () => ({ platform: () => platformName }));
mock.module("@tauri-apps/plugin-process", () => ({ relaunch: async () => {} }));
mock.module("@tauri-apps/plugin-updater", () => ({
  check: async () => {
    checks += 1;
    return null;
  },
}));

const mark = process.env.VITE_DUKTO_STORE ?? "";
const { appUpdates } = await import("./app-updates");

beforeEach(() => {
  checks = 0;
  platformName = "macos";
  process.env.VITE_DUKTO_STORE = "";
});

afterAll(() => {
  process.env.VITE_DUKTO_STORE = mark;
});

test("the website version asks the feed", async () => {
  await appUpdates.checkForUpdates();
  expect(checks).toBe(1);
});

test("the Mac App Store version never asks the feed", async () => {
  process.env.VITE_DUKTO_STORE = "1";
  await appUpdates.checkForUpdates();
  expect(checks).toBe(0);
  expect(appUpdates.state.status).toBe("upToDate");
});

test("a phone never asks the feed", async () => {
  for (platformName of ["ios", "android"]) await appUpdates.checkForUpdates();
  expect(checks).toBe(0);
});
