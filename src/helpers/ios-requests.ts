import { platform } from "@tauri-apps/plugin-os";
import { isMobilePlatform } from "./mobile-platform";

/**
 * iOS can end the network process of the page while the app is in the background. A request that
 * still waits, such as an open photo picker, then fails, and Tauri sends it again: the command runs
 * twice and the first answer is lost. After one failed request, Tauri sends all the others as
 * messages, which do not need that process. This makes the first request fail before it leaves the
 * page. Android always uses messages.
 */
export function sendRequestsAsMessagesOnIos(): void {
  if (!isMobilePlatform() || platform() !== "ios") return;
  const original = window.fetch;
  const withoutRequests = (...[input, init]: Parameters<typeof fetch>) =>
    String(input).startsWith("ipc:")
      ? Promise.reject(new TypeError("Dukto sends requests as messages on iOS"))
      : original.call(window, input, init);
  window.fetch = Object.assign(withoutRequests, original);
}

// `src/index.tsx` imports this module first, because other modules send requests as they load.
sendRequestsAsMessagesOnIos();
