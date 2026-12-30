import { useRouter } from "@tanstack/solid-router";
import { createSignal, onCleanup } from "solid-js";
import { menuStep } from "./menu-step";

/**
 * One history step for a card menu, like a dialog: opening pushes a step on the same address,
 * and closing takes it away, so Back closes the menu and the next Back does what it did before.
 * Without a router, the menu stays a plain open state.
 */
export function createMenuHistory(id: string) {
  const router = useRouter();
  const [open, setOpen] = createSignal(false);
  const hasStep = () =>
    (router?.history.location.state as { menu?: string } | undefined)?.menu === id;

  function removeStep() {
    if (!router) return;
    const step = menuStep(true, false, router.history.canGoBack());
    if (step === "back") router.history.back();
    else if (step === "replace") router.history.replace(router.history.location.href);
  }

  function onOpenChange(next: boolean) {
    if (!router) {
      setOpen(next);
      return;
    }
    setOpen(next);
    const step = menuStep(hasStep(), next, router.history.canGoBack());
    if (step === "push") router.history.push(router.history.location.href, { menu: id });
    else if (step === "back") router.history.back();
    else if (step === "replace") router.history.replace(router.history.location.href);
  }

  if (router) {
    // The history only closes a menu. Landing on an old menu step again, by Forward, does
    // not open it: the person opens it by the trigger, and then Back closes it.
    const unsubscribe = router.history.subscribe(({ location, action }) => {
      if (action.type !== "BACK" && action.type !== "GO") return;
      if (open() && (location.state as { menu?: string } | undefined)?.menu !== id) {
        // Back took the menu step away; the menu is already closed when it closed another way.
        setOpen(false);
      }
    });
    onCleanup(() => {
      unsubscribe();
      if (open() && hasStep()) removeStep();
    });
  }

  return { open, onOpenChange };
}
