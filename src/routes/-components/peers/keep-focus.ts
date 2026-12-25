import { onCleanup, onMount } from "solid-js";

/**
 * Many buttons of a card leave the page when they are used, such as Send. The focus would go to the
 * top of the page, and a person with a keyboard or a screen reader would lose their place.
 */
export function keepFocus(card: () => HTMLElement) {
  let focused: HTMLElement | undefined;
  let removed = -1;
  const removeButtons = () => [...card().querySelectorAll<HTMLElement>("[data-remove-file]")];

  onMount(() => {
    const root = card();
    const enter = (event: FocusEvent) => {
      focused = event.target as HTMLElement;
      removed = removeButtons().indexOf(focused);
    };
    const leave = (event: FocusEvent) => {
      // A control that leaves the page is gone by then, and keeps its place here.
      queueMicrotask(() => {
        const left = event.target as HTMLElement;
        if (focused === left && left.isConnected && document.activeElement !== left)
          focused = undefined;
      });
    };
    const observer = new MutationObserver(() => {
      if (!focused || focused.isConnected || document.activeElement !== document.body) return;
      const rows = removed < 0 ? [] : removeButtons();
      // Never a control that ends something: a key that is held down would press it.
      const next =
        rows[Math.min(removed, rows.length - 1)] ??
        root.querySelector<HTMLElement>(".peer-actions-trigger:not(:disabled)") ??
        root.querySelector<HTMLElement>("[tabindex='0']");
      focused = undefined;
      next?.focus({ preventScroll: true });
    });
    root.addEventListener("focusin", enter);
    root.addEventListener("focusout", leave);
    observer.observe(root, { childList: true, subtree: true });
    onCleanup(() => observer.disconnect());
  });
}
