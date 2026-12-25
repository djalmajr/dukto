import { onCleanup } from "solid-js";

/**
 * How long a press does nothing after a dialog or a menu closes. The second half of a double tap
 * starts in up to 300 ms, the limit of Android.
 */
const DOUBLE_TAP_MS = 300;

interface Press {
  /** It went down after the layer closed, so the page never hears of it. */
  early: boolean;
  /** Its click was meant for a layer that is gone. */
  ignored: boolean;
  touch: boolean;
}

/**
 * Keeps a press that was meant for a dialog or a menu from reaching what was behind it. What counts
 * is when the pointer goes down, however late the release is. The keyboard, a screen reader, and
 * scrolling are not affected.
 */
export function createPressGuard(page: EventTarget, now = () => performance.now()) {
  const down = new Map<number, Press>();
  /** The last press that ended. Its click may still come. */
  let released: { press: Press; at: number } | undefined;
  let closedAt = Number.NEGATIVE_INFINITY;
  let keyAt = Number.NEGATIVE_INFINITY;

  const drop = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const isReleaseIgnored = (event: Event) =>
    released?.press.ignored && event.timeStamp - released.at < DOUBLE_TAP_MS;

  const on = <T extends Event>(type: string, listener: (event: T) => void) =>
    page.addEventListener(type, listener as EventListener, true);

  on<KeyboardEvent>("keydown", (event) => {
    keyAt = event.timeStamp;
  });
  on<PointerEvent>("pointerdown", (event) => {
    keyAt = Number.NEGATIVE_INFINITY;
    released = undefined;
    // The system can take the release of a mouse, for example when it moves the window. There is only
    // one mouse or pen, so a new press means that the last one ended.
    for (const [id, press] of down) if (!press.touch) down.delete(id);
    const early = event.timeStamp - closedAt < DOUBLE_TAP_MS;
    down.set(event.pointerId, { early, ignored: early, touch: event.pointerType === "touch" });
    if (early) drop(event);
  });
  for (const type of ["pointerup", "pointercancel"]) {
    on<PointerEvent>(type, (event) => {
      const press = down.get(event.pointerId);
      down.delete(event.pointerId);
      if (!press) return;
      if (type === "pointerup") released = { press, at: event.timeStamp };
      // Something that is being dragged must still hear that the drag ended.
      if (press.early) drop(event);
    });
  }
  // With touch, these come after the release.
  for (const type of ["mousedown", "mouseup"]) {
    on<MouseEvent>(type, (event) => {
      if ([...down.values()].some((press) => press.ignored) || isReleaseIgnored(event)) drop(event);
    });
  }
  on<MouseEvent>("click", (event) => {
    // From the keyboard or a screen reader.
    if (event.detail === 0) return;
    if (isReleaseIgnored(event)) drop(event);
    released = undefined;
  });

  return {
    /** A dialog or a menu left the screen. */
    layerClosed() {
      const time = now();
      // Who closes with the keyboard has no tap on its way.
      if (time - keyAt < DOUBLE_TAP_MS) return;
      closedAt = time;
      for (const press of down.values()) press.ignored = true;
      if (released) released.press.ignored = true;
    },
  };
}

const guard = typeof window === "undefined" ? undefined : createPressGuard(window);

/** Goes inside the content of every dialog and menu, and leaves the screen with it. */
export function PressGuard() {
  onCleanup(() => guard?.layerClosed());
  return null;
}
