/**
 * An open card menu is one step of the page history, so that Back on Android closes it. Closing it
 * takes that step away. Another step would make Back open the menu again.
 */
export function menuStep(
  shown: boolean,
  wanted: boolean,
  canGoBack: boolean,
): "push" | "replace" | "back" | undefined {
  if (shown === wanted) return undefined;
  if (!shown) return "push";
  return canGoBack ? "back" : "replace";
}
