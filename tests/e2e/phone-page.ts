/// <reference lib="dom.iterable" />

import type { TauriFixtures } from "e2e-tauri";

type Tauri = TauriFixtures["tauri"];

interface PhoneOptions {
  platform: "android" | "ios";
  /** What the system answers about notifications, also when Dukto asks. */
  permission?: "granted" | "denied" | "prompt";
  /** Whether iOS refused the local network before the page opened. */
  localNetworkDenied?: boolean;
  /** Whether the usage question still asks when the page opens. */
  usagePending?: boolean;
  width?: number;
  height?: number;
}

/**
 * Opens the page of the app a second time, in a frame of the size of a phone. There it finds the
 * platform of a phone and a native side that this script plays, so no screen of the system opens.
 * What a real phone does with each command is not checked here.
 */
async function installPhone({
  platform,
  permission = "granted",
  localNetworkDenied = false,
  usagePending = false,
  width = 360,
  height = 600,
}: PhoneOptions) {
  const frame = document.createElement("iframe");
  frame.style.cssText = `position:fixed;left:0;top:0;z-index:1000;border:0;width:${width}px;height:${height}px`;
  // Any file of the app. The first document of a frame would have no history, which closes dialogs.
  frame.src = (document.querySelector("link[rel=stylesheet]") as HTMLLinkElement).href;
  document.body.append(frame);
  await new Promise((loaded) => frame.addEventListener("load", loaded, { once: true }));
  const page = frame.contentWindow as Window & Record<string, unknown>;
  const settings = {
    destination_dir: "/storage/emulated/0/Download",
    display_name: null,
    peer_order: [],
    run_in_background: false,
    notifications: false,
  };
  const callbacks: ((event: unknown) => void)[] = [];
  const listeners: { event: string; handler: number }[] = [];
  const phone = {
    calls: [] as string[],
    usage: { ask: usagePending, enabled: false },
    /** Sends an event of the native side to the page. */
    emit(event: string, payload: unknown) {
      for (const listener of listeners) {
        if (listener.event === event) callbacks[listener.handler]({ event, payload, id: 0 });
      }
    },
    failing: "",
    permission,
    settings,
    /** Leaves the app for another screen, or comes back. */
    show(state: "visible" | "hidden") {
      Object.defineProperty(page.document, "visibilityState", { value: state, configurable: true });
      page.document.dispatchEvent(new Event("visibilitychange"));
    },
    button: (name: string) =>
      [...page.document.querySelectorAll("button")].filter(
        (button) => (button.getAttribute("aria-label") ?? button.innerText.trim()) === name,
      ),
    option: (name: string) =>
      [...page.document.querySelectorAll<HTMLInputElement>("input[role=switch]")].find((option) =>
        option.labels?.[0]?.innerText.includes(name),
      ),
    text: () => page.document.body.innerText,
    /** The box of a transfer. */
    box: (id: string) =>
      page.document.querySelector<HTMLElement>(`[data-transfer-id="${CSS.escape(id)}"]`),
  };
  const answer = (
    command: string,
    args: { enabled?: boolean; event?: string; handler?: number },
  ) => {
    if (command === "plugin:event|listen") {
      listeners.push({ event: args.event as string, handler: args.handler as number });
    }
    if (/^open_|notification|background/.test(command) && !command.startsWith("notif")) {
      phone.calls.push("enabled" in args ? `${command} ${args.enabled}` : command);
    }
    if (command === phone.failing) throw "failed";
    if (command === "get_usage_sharing") return { ...phone.usage };
    if (command === "set_usage_sharing") {
      phone.usage = { ask: false, enabled: args.enabled === true };
      return { ...phone.usage };
    }
    if (command === "get_settings") return { ...settings };
    if (command === "get_peers") return [];
    if (command === "import_internet_invite") {
      return {
        can_send: true,
        session_id: "invited",
        peer_id: "internet-peer",
        peer: {
          device_id: "internet-peer",
          display_name: "Internet device",
          hostname: "far-away",
          platform: "linux",
        },
        expires_at_unix: 0,
        status: { state: "ready", route: "direct" },
      };
    }
    if (command === "local_network_denied") return localNetworkDenied;
    if (command === "get_device_info") {
      return {
        device_id: "phone",
        display_name: "The phone with a name that does not fit in the header",
        hostname: "a-long-network-name-that-does-not-fit-either.local",
        platform,
      };
    }
    if (command.endsWith("notification_permission")) return phone.permission;
    if (command === "set_notifications") settings.notifications = args.enabled === true;
    if (command === "set_run_in_background") settings.run_in_background = args.enabled === true;
    return null;
  };
  Object.assign(page, {
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: (callback: (event: unknown) => void) => callbacks.push(callback) - 1,
      unregisterCallback: () => {},
      invoke: async (command: string, args = {}) => answer(command, args),
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    __TAURI_OS_PLUGIN_INTERNALS__: { platform },
  });
  Object.assign(window, { phone });
  const html = await (await fetch("/index.html")).text();
  // Without a step of its own, going back to close a dialog can open the file above.
  page.history.pushState(null, "", "/");
  page.document.open();
  page.document.write(html);
  page.document.close();
  return true;
}

/** Reads or drives the page of `openPhone`, as `phone` in the expression. */
export const onPhone = (tauri: Tauri, expression: string) =>
  tauri.evalJs(`(({ phone }) => (${expression}) ?? null)(window)`);

export async function openPhone(tauri: Tauri, options: PhoneOptions) {
  await tauri.evalJs(`(${installPhone.toString()})(${JSON.stringify(options)})`);
}
