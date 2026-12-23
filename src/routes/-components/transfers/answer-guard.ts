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
 * Remembers when a mouse, a finger, or a pen went down on one button, because a click carries the
 * time of the release.
 */
export function createPress() {
	let press: { id: number; at: number; released: boolean } | undefined;
	return {
		down(event: PointerInput) {
			// A second finger does not start the press again.
			if (press && !press.released && press.id !== event.pointerId) return;
			press = { id: event.pointerId, at: event.timeStamp, released: false };
		},
		up(event: PointerInput) {
			if (press?.id === event.pointerId) press.released = true;
		},
		cancel(event: PointerInput) {
			if (press?.id === event.pointerId) press = undefined;
		},
		startedAt: () => press?.at,
		/**
		 * Ends the press. Returns when it started. A click without a press counts from itself: it
		 * comes from the keyboard or a screen reader, because a browser gives the button no click for
		 * a pointer that went down elsewhere or was canceled.
		 */
		click(event: Pick<MouseEvent, "detail" | "timeStamp">) {
			const at = event.detail === 0 || !press ? event.timeStamp : press.at;
			press = undefined;
			return at;
		},
	};
}
