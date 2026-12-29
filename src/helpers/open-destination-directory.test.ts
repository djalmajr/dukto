import { expect, mock, test } from "bun:test";

test("asks the backend to open the configured destination", async () => {
  const invokes: string[] = [];
  mock.module("@tauri-apps/api/core", () => ({
    invoke: async (command: string) => {
      invokes.push(command);
    },
  }));

  try {
    const { openDestinationDirectory } = await import("./open-destination-directory");
    await openDestinationDirectory();
    expect(invokes).toEqual(["open_destination_directory"]);
  } finally {
    mock.restore();
  }
});

test("a phone opens the folder once on a double tap, and a computer opens it on every click", async () => {
  const invokes: string[] = [];
  mock.module("@tauri-apps/api/core", () => ({
    invoke: async (command: string) => {
      invokes.push(command);
    },
  }));
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });

  try {
    const { createOpenDestination } = await import("./open-destination-directory");
    for (const [platform, times] of [
      ["android", 1],
      ["ios", 1],
      ["macos", 2],
      ["windows", 2],
      ["linux", 2],
    ] as const) {
      invokes.length = 0;
      const open = createOpenDestination(platform);
      await Promise.all([open(), open()]);
      expect([platform, ...invokes]).toEqual([
        platform,
        ...Array(times).fill("open_destination_directory"),
      ]);
    }
  } finally {
    mock.restore();
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
