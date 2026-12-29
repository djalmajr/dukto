import { afterEach, expect, mock, test } from "bun:test";

type LocalNetwork = typeof import("./local-network");

let copies = 0;

/** Loads the page on a system whose answer to the command waits for the test. */
async function loadPage(platform: string) {
  const calls: string[] = [];
  let send: ((event: { payload: boolean }) => void) | undefined;
  let answer!: (denied: boolean) => void;
  const denied = new Promise<boolean>((resolve) => {
    answer = resolve;
  });
  mock.module("@tauri-apps/plugin-os", () => ({ platform: () => platform }));
  mock.module("@tauri-apps/api/event", () => ({
    listen: async (name: string, callback: typeof send) => {
      calls.push(name);
      send = callback;
      return () => {};
    },
  }));
  mock.module("@tauri-apps/api/core", () => ({
    invoke: (command: string) => {
      calls.push(command);
      return denied;
    },
  }));
  // A new copy of the module for each test, as in a page that opens again.
  const store: LocalNetwork = await import(`./local-network.ts?copy=${++copies}`);
  return { answer, calls, emit: (payload: boolean) => send?.({ payload }), store };
}

afterEach(() => {
  mock.restore();
});

test("a page that opens after the refusal reads it, and the permission takes it away", async () => {
  const { answer, calls, emit, store } = await loadPage("ios");
  expect(store.localNetworkDenied()).toBe(false);
  answer(true);
  await store.localNetworkReady;
  // Nothing can change between the two without the page knowing.
  expect(calls).toEqual(["local-network:denied", "local_network_denied"]);
  expect(store.localNetworkDenied()).toBe(true);
  emit(false);
  expect(store.localNetworkDenied()).toBe(false);
  emit(true);
  expect(store.localNetworkDenied()).toBe(true);
});

test("a change that arrives during the reading wins over the older value", async () => {
  for (const [event, older] of [
    [true, false],
    [false, true],
  ]) {
    const { answer, emit, store } = await loadPage("ios");
    await Promise.resolve();
    emit(event);
    answer(older);
    await store.localNetworkReady;
    expect(store.localNetworkDenied()).toBe(event);
  }
});

test("without a refusal, or on another system, there is no warning", async () => {
  const ios = await loadPage("ios");
  ios.answer(false);
  await ios.store.localNetworkReady;
  expect(ios.store.localNetworkDenied()).toBe(false);

  for (const platform of ["android", "macos", "windows", "linux"]) {
    const { answer, calls, store } = await loadPage(platform);
    answer(true);
    await store.localNetworkReady;
    expect(calls).toEqual([]);
    expect(store.localNetworkDenied()).toBe(false);
  }
});
