/**
 * How long a request that takes the place of another one ignores Accept and Reject. The second half
 * of a double click arrives in up to 500 ms, the usual limit of the systems, and nobody reads who is
 * sending in less than that.
 */
const READING_TIME_MS = 500;

/**
 * Tells whether a press was meant for the request on the screen. Both times come from the clock of
 * the page. `replacedAt` is when the request took the place of another one, and is `undefined` for
 * the request that opened the dialog.
 */
export function isMeantForRequest(pressedAt: number, replacedAt: number | undefined) {
	return replacedAt === undefined || pressedAt - replacedAt >= READING_TIME_MS;
}
