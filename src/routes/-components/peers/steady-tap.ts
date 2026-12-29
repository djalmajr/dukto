import { createSignal } from "solid-js";

/** The second half of a double tap, or a tap that was already on its way, comes in this time. */
const ON_ITS_WAY_MS = 300;

/**
 * A transfer can end at any moment. Then its buttons change and the boxes below it move, so a tap
 * could land on another action. This tells which taps missed what the person saw.
 */
export function createSteadyTap(page: EventTarget, now = () => performance.now()) {
  const [pressing, setPressing] = createSignal(false);
  /** The pointers that are down on a card. */
  const down = new Set<number>();
  let control: Element | null = null;
  let pressedAt = Number.NEGATIVE_INFINITY;
  let changedAt = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const closest = (event: Event, selector: string) =>
    (event.target as Element | null)?.closest?.(selector) ?? null;
  const on = (type: string, listener: (event: PointerEvent) => void) =>
    page.addEventListener(type, listener as EventListener, true);
  /** The system took the release, for example when it moved the window. No click comes. */
  const lose = (event: PointerEvent) => {
    if (event.pointerType === "touch" || !down.delete(event.pointerId)) return;
    if (down.size === 0) setPressing(false);
  };

  on("pointerdown", (event) => {
    control = closest(event, "button");
    pressedAt = event.timeStamp;
    lose(event);
    // The first finger on the screen: the release of any finger before it was lost.
    const lost = event.pointerType === "touch" && event.isPrimary && down.size > 0;
    if (lost) down.clear();
    // Another button of the mouse can open a menu of the system, which keeps the release.
    if (event.button !== 0 || !closest(event, "[data-device-card]")) {
      if (lost) setPressing(false);
      return;
    }
    clearTimeout(timer);
    down.add(event.pointerId);
    setPressing(true);
  });
  on("pointermove", (event) => {
    if (event.buttons === 0) lose(event);
  });
  for (const type of ["pointerup", "pointercancel"])
    on(type, (event) => {
      if (!down.delete(event.pointerId) || down.size > 0) return;
      // With a finger, the click comes after the release.
      timer = setTimeout(() => setPressing(false), ON_ITS_WAY_MS);
    });

  return {
    /** A pointer is down on a card, or its click may still come. Nothing should move by itself. */
    pressing,
    /**
     * The buttons or the places of the boxes changed: a transfer began, ended, or left. It also
     * counts when the person did it, with Dismiss, Send, or Try again, so that the second half of a
     * double tap does not act on the box that took the place of the first.
     */
    changed() {
      changedAt = now();
    },
    /** Whether this click would do something else than what the person pressed. */
    misses(event: MouseEvent): boolean {
      // From the keyboard or a screen reader.
      if (event.detail === 0) return false;
      if (closest(event, "button") !== control) return true;
      return pressedAt >= changedAt && pressedAt - changedAt < ON_ITS_WAY_MS;
    },
  };
}
