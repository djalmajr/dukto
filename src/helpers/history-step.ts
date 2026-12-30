import { useRouter } from "@tanstack/solid-router";
import { onCleanup } from "solid-js";
import { menuStep } from "./menu-step";

/**
 * One history step for an open thing, like a dialog: opening pushes a step on
 * the same address, and closing takes it away, so Back closes it and the next
 * Back does what it did before. Without a router, the step does nothing.
 * `onExternalClose` runs when Back or Forward takes the step away.
 */
export function createHistoryStep(id: string, onExternalClose: () => void) {
  const router = useRouter();
  // `history.back()` takes effect after the call returns, so a second
  // `remove()` in the same update would see the step still there and go back
  // again. Once a removal starts, it is the only one until the next push.
  let removing = false;
  const hasStep = () =>
    (router?.history.location.state as unknown as Record<string, unknown> | undefined)?.[id] ===
    true;

  function push() {
    if (!router || hasStep()) return;
    removing = false;
    router.history.push(router.history.location.href, { [id]: true });
  }

  function remove() {
    if (!router || removing || !hasStep()) return;
    removing = true;
    const step = menuStep(true, false, router.history.canGoBack());
    if (step === "back") router.history.back();
    else if (step === "replace") router.history.replace(router.history.location.href);
  }

  if (router) {
    const unsubscribe = router.history.subscribe(({ location, action }) => {
      if (action.type !== "BACK" && action.type !== "GO") return;
      if ((location.state as unknown as Record<string, unknown> | undefined)?.[id] !== true) {
        removing = true;
        onExternalClose();
      }
    });
    onCleanup(() => {
      unsubscribe();
      if (hasStep()) remove();
    });
  }

  return { hasStep, push, remove };
}
