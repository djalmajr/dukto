/** A slow phone can take this long to cover the page with the screen it opens. */
const COVER_TIME = 3000;

/**
 * Opens one screen of the system for each press. A second tap, before that screen covers the page,
 * would open it twice. Resolves to `false` when the press was ignored. After a failure, or when the
 * person comes back, the next press works at once.
 */
export function createOpenOnce(
  open: () => Promise<void>,
  now: () => number = () => performance.now(),
): () => Promise<boolean> {
  let opening = false;
  let ignoreUntil = Number.NEGATIVE_INFINITY;

  return async () => {
    if (opening || now() < ignoreUntil) return false;
    opening = true;
    let returned = false;
    // Leaving is not enough: a tap can still reach the page while the other screen comes up.
    const pageChanged = () => {
      if (document.visibilityState === "hidden") {
        ignoreUntil = Number.POSITIVE_INFINITY;
        return;
      }
      returned = true;
      ignoreUntil = Number.NEGATIVE_INFINITY;
      document.removeEventListener("visibilitychange", pageChanged);
    };
    document.addEventListener("visibilitychange", pageChanged);
    try {
      await open();
      // The answer can come after the person has returned, or while the page is covered.
      if (!returned) ignoreUntil = Math.max(ignoreUntil, now() + COVER_TIME);
      return true;
    } catch (error) {
      document.removeEventListener("visibilitychange", pageChanged);
      ignoreUntil = Number.NEGATIVE_INFINITY;
      throw error;
    } finally {
      opening = false;
    }
  };
}
