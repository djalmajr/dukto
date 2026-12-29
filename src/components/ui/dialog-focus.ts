interface Origin {
  /** Where the focus was, best first. */
  controls: Element[];
  /** The dialog that this one covers. */
  below: Element | undefined;
}

const origins = new WeakMap<Element, Origin>();

function tryFocus(element: Element | null | undefined) {
  (element as HTMLElement | null | undefined)?.focus({ preventScroll: true });
  return Boolean(element) && document.activeElement === element;
}

/** Records what has the focus before `dialog` takes it. */
export function rememberFocus(dialog: Element) {
  const controls: Element[] = [];
  const active = document.activeElement;
  if (active && active !== document.body) controls.push(active);
  const below = [...document.querySelectorAll("[role=dialog]")].filter((other) => other !== dialog);
  origins.set(dialog, { controls, below: below[below.length - 1] });
}

/**
 * Returns the focus to where it was before `dialog` opened. A control that is gone or disabled
 * gives way to the dialog below, then to what had the focus before that one, then to the page.
 */
export function restoreFocus(dialog: Element) {
  let origin = origins.get(dialog);
  while (origin) {
    if (origin.controls.some(tryFocus) || tryFocus(origin.below)) return;
    origin = origin.below && origins.get(origin.below);
  }
  tryFocus(document.querySelector("main"));
}

/**
 * Moves the focus to `dialog` when the control that has it is disabled or leaves the dialog. No
 * browser tells the page about it: Chrome and WebView2 drop the focus, WebKit keeps it on a disabled
 * control. Returns a function that stops it.
 */
export function keepFocus(dialog: HTMLElement) {
  const observer = new MutationObserver(() => {
    const active = document.activeElement;
    const dialogs = document.querySelectorAll("[role=dialog]");
    const lost =
      !active || active === document.body
        ? dialogs[dialogs.length - 1] === dialog
        : dialog.contains(active) && active.matches(":disabled");
    if (lost) dialog.focus({ preventScroll: true });
  });
  observer.observe(dialog, { attributeFilter: ["disabled"], childList: true, subtree: true });
  return () => observer.disconnect();
}

/** Moves the focus to the last control of `dialog` that Tab can reach. */
export function focusLastControl(dialog: Element) {
  [...dialog.querySelectorAll<HTMLElement>("*")]
    .reverse()
    .some(
      (element) =>
        element.tabIndex >= 0 && !element.hasAttribute("data-focus-trap") && tryFocus(element),
    );
}
