import type { JSX } from "solid-js";
import { Show } from "solid-js";
import { Portal } from "solid-js/web";

interface ToastProps {
  children: JSX.Element;
  open: boolean;
}

/**
 * The live region is always on the page, because a screen reader may ignore one that arrives with
 * its text. A dialog hides everything outside it, except an element with `data-live-announcer`.
 * It always appears just below the header, which is 45 pixels high and 60 on a phone.
 */
function Toast(props: ToastProps) {
  return (
    <Portal>
      <div
        aria-live="polite"
        data-live-announcer="true"
        class="pointer-events-none fixed inset-x-4 top-[calc(45px+0.75rem+env(safe-area-inset-top))] z-[60] flex justify-center touch:top-[calc(60px+0.75rem+env(safe-area-inset-top))]"
      >
        <Show when={props.open}>
          <output class="max-w-sm rounded-lg bg-foreground px-3.5 py-2.5 text-xs font-medium text-background shadow-popover">
            {props.children}
          </output>
        </Show>
      </div>
    </Portal>
  );
}

export default Toast;
