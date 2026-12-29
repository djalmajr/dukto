import { useRouter, useSearch } from "@tanstack/solid-router";
import { type RouteDialog, dialogStep } from "./dialog-step";

/** The dialog in the address of the page, and how to change it. */
export function createDialogRoute() {
  const router = useRouter();
  const search = useSearch({ strict: false });
  const shown = (): RouteDialog | undefined => {
    const { internet, settings } = search() as { internet?: boolean; settings?: boolean };
    if (settings === true) return "settings";
    return internet === true ? "internet" : undefined;
  };
  const show = async (wanted: RouteDialog | undefined) => {
    const step = dialogStep(shown(), wanted, router.history.canGoBack());
    if (!step) return;
    if (step === "back") {
      router.history.back();
      return;
    }
    await router.navigate({
      to: "/",
      search: {
        internet: wanted === "internet" || undefined,
        settings: wanted === "settings" || undefined,
      },
      replace: step === "replace",
    });
  };
  return { shown, show };
}
