import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const globals = globalThis as Record<string, unknown>;
const originalWindow = globals.window;

afterEach(() => {
  globals.window = originalWindow;
});

function openPage(platform: string) {
  const requests: string[] = [];
  globals.window = {
    __TAURI_OS_PLUGIN_INTERNALS__: { platform },
    fetch: (input: string) => {
      requests.push(input);
      return Promise.resolve("answer");
    },
  };
  return { fetch: (input: string) => window.fetch(input) as Promise<unknown>, requests };
}

describe("requests of Tauri on iOS", () => {
  // This test comes first: the module acts when it loads, and it loads once.
  test("after the module loads, a request fails before it leaves the page, and others still work", async () => {
    const page = openPage("ios");
    await import("./ios-requests");

    // Mutation captured: a request that leaves the page runs its command, and Tauri repeats it.
    await expect(page.fetch("ipc://localhost/plugin%3Adialog%7Copen")).rejects.toThrow("messages");
    expect(page.requests).toEqual([]);
    expect(await page.fetch("tauri://localhost/index.html")).toBe("answer");
  });

  test("the other systems keep the requests of Tauri", async () => {
    const { sendRequestsAsMessagesOnIos } = await import("./ios-requests");
    for (const platform of ["android", "macos", "windows", "linux"]) {
      const page = openPage(platform);
      sendRequestsAsMessagesOnIos();
      expect(await page.fetch("ipc://localhost/get_peers")).toBe("answer");
      expect(page.requests).toEqual(["ipc://localhost/get_peers"]);
    }
  });

  test("the app loads the module before the modules that send requests as they load", () => {
    const entry = readFileSync(new URL("../index.tsx", import.meta.url), "utf8");
    expect(entry.match(/^import .*$/m)?.[0]).toBe('import "./helpers/ios-requests";');
  });
});
