export type RouteDialog = "internet" | "settings";

/**
 * An open dialog is one step of the page history, so that Back on Android closes it. Closing it takes
 * that step away. Another step would make Back open the dialog again.
 */
export function dialogStep(
  shown: RouteDialog | undefined,
  wanted: RouteDialog | undefined,
  canGoBack: boolean,
): "push" | "replace" | "back" | undefined {
  if (shown === wanted) return undefined;
  if (!shown) return "push";
  return wanted || !canGoBack ? "replace" : "back";
}
