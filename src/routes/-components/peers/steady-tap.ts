import { createSignal } from "solid-js";

/** The second half of a double tap, or a tap that was already on its way, comes in this time. */
const ON_ITS_WAY_MS = 300;

/**
 * A transfer can end at any moment. Then its buttons change and the boxes below it move, so a tap
 * could land on another action. This tells which taps missed what the person saw.
 */
export function createSteadyTap(page: EventTarget, now = () => performance.now()) {
  const [pressing, setPressing] = createSignal(false);
  let control: Element | null = null;
  let pressedAt = Number.NEGATIVE_INFINITY;
  let changedAt = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controlOf = (event: Event) => (event.target as Element | null)?.closest?.("button") ?? null;

  page.addEventListener(
    "pointerdown",
    (event) => {
      clearTimeout(timer);
      control = controlOf(event);
      pressedAt = event.timeStamp;
      setPressing(true);
    },
    true,
  );
  for (const type of ["pointerup", "pointercancel"])
    page.addEventListener(
      type,
      () => {
        clearTimeout(timer);
        // With a finger, the click comes after the release.
        timer = setTimeout(() => setPressing(false), ON_ITS_WAY_MS);
      },
      true,
    );

  return {
    /** A pointer is down, or its click may still come. Nothing should move by itself. */
    pressing,
    /** The buttons or the places of the boxes changed without the person asking for it. */
    changed() {
      changedAt = now();
    },
    /** Whether this click would do something else than what the person pressed. */
    misses(event: MouseEvent): boolean {
      // From the keyboard or a screen reader.
      if (event.detail === 0) return false;
      if (controlOf(event) !== control) return true;
      return pressedAt >= changedAt && pressedAt - changedAt < ON_ITS_WAY_MS;
    },
  };
}
