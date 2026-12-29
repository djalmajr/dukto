import { onCleanup, onMount } from "solid-js";

/**
 * Many buttons of a card leave the page when they are used, such as Send. The focus would go to the
 * top of the page, and a person with a keyboard or a screen reader would lose their place. When the
 * box of a transfer stays, its summary takes the focus, and when the person collapses the card, its
 * arrow does. When the card itself leaves, the page content takes the focus. `actionRuns` says that the focus was in the
 * menu of the card, which is not inside it.
 */
export function keepFocus(card: () => HTMLElement, actionRuns: () => boolean) {
  let focused: HTMLElement | undefined;
  let removed = -1;
  let box: Element | null = null;
  const removeButtons = () => [...card().querySelectorAll<HTMLElement>("[data-remove-file]")];

  onMount(() => {
    const root = card();
    const enter = (event: FocusEvent) => {
      focused = event.target as HTMLElement;
      removed = removeButtons().indexOf(focused);
      box = focused.closest("[data-transfer-id]");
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
        root.querySelector<HTMLElement>("[data-card-toggle][aria-expanded=false]") ??
        (box?.isConnected ? box.querySelector<HTMLElement>("[data-transfer-toggle]") : null) ??
        root.querySelector<HTMLElement>(".peer-actions-trigger:not(:disabled)") ??
        root.querySelector<HTMLElement>("[data-card-toggle]") ??
        root.querySelector<HTMLElement>("[tabindex='0']");
      focused = undefined;
      next?.focus({ preventScroll: true });
    });
    root.addEventListener("focusin", enter);
    root.addEventListener("focusout", leave);
    observer.observe(root, { childList: true, subtree: true });
    onCleanup(() => {
      observer.disconnect();
      const active = document.activeElement;
      const menu = document.querySelector(".peer-actions-menu");
      const hadFocus =
        root.contains(active) ||
        Boolean(menu?.contains(active)) ||
        (actionRuns() && active === document.body);
      if (!hadFocus) return;
      // The card is still on the page here. A dialog that opens at the same time keeps the focus.
      queueMicrotask(() => {
        const now = document.activeElement;
        if (!now || now === document.body || !now.isConnected)
          document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
      });
    });
  });
}
