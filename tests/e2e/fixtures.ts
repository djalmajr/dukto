import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { type Locator, test as base, expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";
import { cliPath, quicPort } from "./environment.ts";

export interface Sending {
  /** Settles when the command-line tool exits, with its exit code and its output. */
  readonly result: Promise<{ code: number | null; output: string }>;
  /** Freezes the sending device, as when it sleeps. It neither sends nor answers until `resume`. */
  pause: () => void;
  resume: () => void;
}

interface SendOptions {
  /** The name of the sending device. Each name is another device. */
  from?: string;
  /** How many seconds the sender waits for the whole transfer. */
  timeout?: number;
}

function networkAddress(): string {
  const found = Object.values(networkInterfaces())
    .flat()
    .find((a) => a?.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."));
  return found?.address ?? "127.0.0.1";
}

interface Receiver {
  /** Puts the device on the list and prepares what Add files gives, without a system window. */
  offer: (names: string[]) => Promise<void>;
  /** Makes the app send a file of this size to the device. */
  receive: (size: number) => Promise<void>;
  /** Freezes the device, as when it sleeps. It neither reads nor answers until `resume`. */
  pause: () => void;
  resume: () => void;
}

interface Fixtures {
  /** The folder where the app saves files. */
  destination: string;
  /** Another device on the list of the app, which accepts everything. */
  receiver: Receiver;
  /** Sends a file to the app from the command-line tool, as another device. */
  send: (name: string, content: Buffer, options?: SendOptions) => Sending;
}

export const test = base.extend<TauriFixtures>().extend<Fixtures>({
  destination: async ({ tauri }, use) => {
    const settings = (await tauri.invoke("get_settings")) as { destination_dir: string };
    await use(settings.destination_dir);
  },
  receiver: async ({ tauri }, use) => {
    const directory = mkdtempSync(path.join(tmpdir(), "dukto-e2e-"));
    const port = quicPort + 1;
    const device = spawn(cliPath, [
      "--json",
      "--data-dir",
      path.join(directory, "identity"),
      "--name",
      "Test receiver",
      "receive",
      "--destination",
      directory,
      "--port",
      String(port),
      "--accept",
    ]);
    try {
      await new Promise<void>((resolve, reject) => {
        device.once("error", reject);
        device.once("exit", (code) => reject(new Error(`the receiver ended with ${code}`)));
        device.stdout.once("data", () => resolve());
      });
      // The test does not depend on the discovery of the network.
      const peer = {
        device_id: "test-receiver",
        display_name: "Test receiver",
        hostname: "test",
        platform: "linux",
        // The page refuses 127.0.0.1, because no real device announces it.
        addresses: [networkAddress()],
        port,
        protocol_version: "0.2",
      };
      const join = () =>
        tauri.evalJs(
          `window.__TAURI__.event.emit("peer:found", ${JSON.stringify(peer)}).then(() => true)`,
        );
      await use({
        offer: async (names) => {
          const files = names.map((name) => path.join(directory, name));
          for (const file of files) writeFileSync(file, "test");
          await tauri.evalJs(`(() => {
            const send = window.fetch;
            window.fetch = (input, init) =>
              decodeURIComponent(String(input.url ?? input)).includes("plugin:dialog|open")
                ? new Promise((choose) => setTimeout(choose, 300)).then(() =>
                    new Response(${JSON.stringify(JSON.stringify(files))}, {
                      headers: { "Content-Type": "application/json", "Tauri-Response": "ok" } }))
                : send(input, init);
            return true;
          })()`);
          await join();
        },
        receive: async (size) => {
          const file = path.join(directory, "large.bin");
          writeFileSync(file, Buffer.alloc(size));
          await join();
          await tauri.invoke("send_to_peer", {
            deviceId: peer.device_id,
            paths: [file],
            peerAddress: "127.0.0.1",
            peerPort: port,
          });
        },
        pause: () => void device.kill("SIGSTOP"),
        resume: () => void device.kill("SIGCONT"),
      });
    } finally {
      device.kill("SIGKILL");
      rmSync(directory, { recursive: true, force: true });
    }
  },
  // biome-ignore lint/correctness/noEmptyPattern: the runner reads the names of the fixtures here.
  send: async ({}, use) => {
    const directory = mkdtempSync(path.join(tmpdir(), "dukto-e2e-"));
    const senders: ChildProcess[] = [];
    try {
      await use((name, content, { from = "Test sender", timeout = 60 } = {}) => {
        const device = path.join(directory, from);
        mkdirSync(device, { recursive: true });
        const file = path.join(device, name);
        writeFileSync(file, content);
        const sender = spawn(cliPath, [
          "--json",
          "--data-dir",
          path.join(device, "identity"),
          "--name",
          from,
          "send",
          "--address",
          `127.0.0.1:${quicPort}`,
          "--timeout",
          String(timeout),
          file,
        ]);
        senders.push(sender);
        let output = "";
        sender.stdout.on("data", (text) => {
          output += text;
        });
        sender.stderr.on("data", (text) => {
          output += text;
        });
        const result = new Promise<{ code: number | null; output: string }>((resolve, reject) => {
          sender.once("error", reject);
          sender.once("close", (code) => resolve({ code, output }));
        });
        result.catch(() => {}); // The test that waits for it reports the failure.
        return {
          result,
          pause: () => void sender.kill("SIGSTOP"),
          resume: () => void sender.kill("SIGCONT"),
        };
      });
    } finally {
      for (const sender of senders) sender.kill("SIGKILL"); // A paused process ignores the others.
      rmSync(directory, { recursive: true, force: true });
    }
  },
});

export async function expectSent({ result }: Sending) {
  const { code, output } = await result;
  expect(output).toContain('"event":"sent"');
  expect(code).toBe(0);
}

export async function expectRejected({ result }: Sending) {
  const { code, output } = await result;
  expect(output).toContain('"event":"error"');
  expect(output).toMatch(/reject/i);
  expect(code).toBe(1);
}

/** Makes the next answer to a request fail on its way to the native side, once. */
export async function failNextAnswer(tauri: TauriFixtures["tauri"]) {
  await tauri.evalJs(`(() => {
    const send = window.fetch;
    window.fetch = (input, init) => {
      if (!String(input).endsWith("/respond_transfer")) return send(input, init);
      window.fetch = send;
      const headers = { "Content-Type": "text/plain", "Tauri-Response": "error" };
      return Promise.resolve(new Response("connection lost", { headers }));
    };
    return true;
  })()`);
}

/** What a screen reader says after the title of the dialog that has the focus. */
export function readDescription(tauri: TauriFixtures["tauri"]) {
  return tauri.evalJs(`(() => {
    const ids = document.activeElement.getAttribute("aria-describedby")?.split(" ") ?? [];
    return ids.map((id) => document.getElementById(id)?.innerText).join(" ");
  })()`);
}

/**
 * Waits until the request on the screen can be answered. A request ignores Accept and Reject for its
 * first 500 ms, and nothing on the page shows it, so this reads the clock of the page.
 */
export async function waitToAnswer(tauri: TauriFixtures["tauri"]) {
  const now = async () => Number(await tauri.evalJs("performance.now()"));
  const seenAt = await now();
  await expect.poll(async () => (await now()) - seenAt).toBeGreaterThan(500);
}

/** Answers the request on the screen as a person does, after the time it takes to read it. */
export async function answer(
  tauri: TauriFixtures["tauri"],
  request: Locator,
  name: "Accept" | "Reject",
  how: "tap" | "Enter" = "tap",
) {
  await expect(request).toBeVisible();
  await waitToAnswer(tauri);
  const button = request.getByRole("button", name);
  if (how === "tap") await button.tap();
  else await button.press("Enter");
}

/** Returns a function that lists who asked to send since now, in order of arrival. */
export async function watchRequests(tauri: TauriFixtures["tauri"]) {
  await tauri.evalJs(`(() => {
    const { listen } = window.__TAURI__.event;
    const senders = [];
    window.e2eRequestIds = [];
    void listen("transfer:incoming", ({ payload }) => {
      window.e2eRequestIds.push(payload.transfer_id);
      senders.push(payload.sender.display_name);
    })
      .then(() => { window.e2eSenders = senders; });
    return true;
  })()`);
  const senders = () => tauri.evalJs("window.e2eSenders ?? null");
  await expect.poll(senders).toEqual([]);
  return senders;
}

/** Shows a transfer that only the page knows, to control each event of it. */
export async function startFakeReceive(tauri: TauriFixtures["tauri"]) {
  const id = `fake-${Date.now()}`;
  const emit = async (event: string, payload: unknown) => {
    await tauri.evalJs(
      `window.__TAURI__.event.emit(${JSON.stringify(event)}, ${JSON.stringify(payload)}).then(() => true)`,
    );
  };
  const sender = { device_id: id, display_name: "Fake sender", hostname: "", platform: "linux" };
  await emit("transfer:incoming", {
    transfer_id: id,
    sender_device_id: id,
    sender,
    item_count: 1,
    total_size: 10_000_000,
  });
  await emit("transfer:accepted", id);
  return {
    progress: (bytes: number) =>
      emit("transfer:progress", {
        transfer_id: id,
        bytes_sent: bytes,
        bytes_total: 10_000_000,
        speed_bps: 2 * 1024 * 1024,
        percent: bytes / 100_000,
      }),
    fail: (error: string) => emit("transfer:receive-error", { transfer_id: id, error }),
  };
}

/**
 * Presses Tab where the focus is. The engine needs a locator for a key, and it starts from the top
 * of the page when the focus is on a dialog instead of a control. A browser goes on from the dialog.
 */
export async function pressTab(tauri: TauriFixtures["tauri"], { shift = false } = {}) {
  await tauri.evalJs(`(() => {
    const from = document.activeElement;
    const key = { key: "Tab", code: "Tab", shiftKey: ${shift}, bubbles: true, cancelable: true };
    if (from.dispatchEvent(new KeyboardEvent("keydown", key))) {
      const follows = ${shift} ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      const controls = [...document.querySelectorAll("a[href], button, input, [tabindex]")].filter(
        (control) =>
          control.tabIndex >= 0 &&
          !control.disabled &&
          !control.closest("[inert]") &&
          control.checkVisibility({ visibilityProperty: true }) &&
          (from === document.body || from.compareDocumentPosition(control) & follows),
      );
      controls.at(${shift} ? -1 : 0)?.focus();
    }
    document.activeElement.dispatchEvent(new KeyboardEvent("keyup", key));
    return true;
  })()`);
}
