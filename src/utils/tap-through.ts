/** A gesture ends in one click. After this time, a click is another one. */
const CLICK_LIMIT_MS = 1000;

/**
 * On a touch screen, a menu chooses when the finger leaves the screen, and closes. The click of the
 * same tap comes after that and lands on what was behind the menu, such as Send. Call this when the
 * finger leaves the screen, and that click does nothing.
 */
export function stopTapThrough(
  page: EventTarget,
  isInside: (target: EventTarget | null) => boolean,
) {
  const stop = (event: Event) => {
    end();
    if (isInside(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const end = () => {
    clearTimeout(timer);
    page.removeEventListener("click", stop, true);
    page.removeEventListener("pointerdown", end, true);
    page.removeEventListener("keydown", end, true);
  };
  const timer = setTimeout(end, CLICK_LIMIT_MS);
  page.addEventListener("click", stop, true);
  // A new gesture has its own click, which must work.
  page.addEventListener("pointerdown", end, true);
  page.addEventListener("keydown", end, true);
}
