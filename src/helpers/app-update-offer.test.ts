import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { offersAppUpdates } from "./app-update-offer";

const root = new URL("../../", import.meta.url);

function read(path: string): string {
  return readFileSync(fileURLToPath(new URL(path, root)), "utf8");
}

describe("who gets updates from Dukto itself", () => {
  test("the desktop versions from the website do", () => {
    for (const name of ["macos", "windows", "linux", undefined]) {
      expect(offersAppUpdates(name, false)).toBe(true);
    }
  });

  test("the store versions do not", () => {
    expect(offersAppUpdates("macos", true)).toBe(false);
    expect(offersAppUpdates("ios", false)).toBe(false);
    expect(offersAppUpdates("android", false)).toBe(false);
  });

  test("only the mark of the build makes it a store version", () => {
    const before = process.env.VITE_DUKTO_STORE ?? "";
    try {
      process.env.VITE_DUKTO_STORE = "";
      expect(offersAppUpdates("macos")).toBe(true);
      process.env.VITE_DUKTO_STORE = "1";
      expect(offersAppUpdates("macos")).toBe(false);
    } finally {
      process.env.VITE_DUKTO_STORE = before;
    }
  });

  test("the check and the button in Settings follow the same rule", () => {
    expect(read("src/stores/app-updates.ts")).toContain(
      "if (!offersAppUpdates(platform())) return null;",
    );
    expect(read("src/routes/__root.tsx")).toContain(
      "showAppUpdates={offersAppUpdates(currentPlatform)}",
    );
  });

  test("the Mac App Store build is marked and has no update address", () => {
    const base = JSON.parse(read("src-tauri/tauri.conf.json"));
    const store = JSON.parse(read("src-tauri/tauri.mas.conf.json"));
    expect(base.plugins.updater.endpoints).toHaveLength(1);
    expect(store.plugins.updater.endpoints).toEqual([]);
    expect(store.bundle.createUpdaterArtifacts).toBe(false);
    // The same steps as every other build, plus the mark.
    expect(base.build.beforeBuildCommand).not.toContain("VITE_DUKTO_STORE");
    expect(store.build.beforeBuildCommand).toBe(
      base.build.beforeBuildCommand.replace(
        "bun run vite:build",
        "VITE_DUKTO_STORE=1 bun run vite:build",
      ),
    );
  });
});
