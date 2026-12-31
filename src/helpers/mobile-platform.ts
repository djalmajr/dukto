import { platform } from "@tauri-apps/plugin-os";

/** Phones and tablets use the touch layout: see the `touch:` variant in `styles/index.css`. */
export function isMobilePlatform(): boolean {
  try {
    return ["android", "ios"].includes(platform());
  } catch {
    return false;
  }
}

/** macOS draws the buttons of the window above the page, so nothing of a dialog can be under them. */
export function hasWindowButtonsAbovePage(): boolean {
  try {
    return platform() === "macos";
  } catch {
    return false;
  }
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
