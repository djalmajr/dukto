import { platform } from "@tauri-apps/plugin-os";

/** Phones and tablets use the touch layout: see the `touch:` variant in `styles/index.css`. */
export function isMobilePlatform(): boolean {
  try {
    return ["android", "ios"].includes(platform());
  } catch {
    return false;
  }
}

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

/**
 * On iOS the on-screen keyboard covers the page and scrolls it to reveal the focused field.
 * Publishes the covered height, so that bottom sheets rise above the keyboard, and keeps the page
 * in place. Android resizes the page instead, see `MainActivity` in `scripts/configure-android.mjs`.
 */
export function trackKeyboardInset(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const update = () => {
    // `innerHeight` shrinks with the keyboard on iOS, but the height of the root element does not.
    const covered = Math.max(0, Math.round(root.clientHeight - viewport.height));
    root.style.setProperty("--keyboard-inset", `${covered}px`);
    if (covered > 0) document.activeElement?.scrollIntoView({ block: "nearest" });
    window.scrollTo(0, 0);
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
}
