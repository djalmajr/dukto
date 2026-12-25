/**
 * How long a request ignores Accept and Reject after it comes on the screen. The second half of a
 * double click arrives in up to 500 ms, the usual limit of the systems, and nobody reads who is
 * sending in less than that.
 */
const READING_TIME_MS = 500;

/**
 * Tells whether a press was meant for the request on the screen. Both times come from the clock of
 * the page.
 */
export function isMeantForRequest(pressedAt: number, shownAt: number) {
  return pressedAt - shownAt >= READING_TIME_MS;
}

type PointerInput = Pick<PointerEvent, "pointerId" | "timeStamp">;

/**
 * Decides whether a click may answer the request on the screen. It has to see every pointer of the
 * page, because a click carries the time of the release, and with touch the browser can give it to a
 * button that came under the finger after the finger went down.
 */
export function createAnswerGuard() {
  const downAt = new Map<number, number>();
  let shownAt = 0;
  /** When a pointer that went down too early was released. Its click may still come. */
  let earlyReleaseAt: number | undefined;
  return {
    /** Another request, or none, is on the screen since `time`. */
    show(time: number) {
      shownAt = time;
    },
    pointerDown(event: PointerInput) {
      downAt.set(event.pointerId, event.timeStamp);
      earlyReleaseAt = undefined;
    },
    pointerEnd(event: PointerInput) {
      const pressedAt = downAt.get(event.pointerId);
      downAt.delete(event.pointerId);
      if (pressedAt !== undefined && !isMeantForRequest(pressedAt, shownAt))
        earlyReleaseAt = event.timeStamp;
    },
    /** A click without a pointer, as from the keyboard or a screen reader, counts from itself. */
    allows(event: Pick<MouseEvent, "detail" | "timeStamp">) {
      if (!isMeantForRequest(event.timeStamp, shownAt)) return false;
      if (event.detail === 0 || earlyReleaseAt === undefined) return true;
      return event.timeStamp - earlyReleaseAt >= READING_TIME_MS;
    },
  };
}
