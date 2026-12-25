import type { JSX } from "solid-js";
import { Show } from "solid-js";
import { Portal } from "solid-js/web";

interface ToastProps {
  children: JSX.Element;
  open: boolean;
}

function Toast(props: ToastProps) {
  return (
    <Show when={props.open}>
      <Portal>
        <div class="pointer-events-none fixed inset-x-4 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-[60] flex justify-center touch:in-[body:has([role=dialog])]:top-[calc(4.5rem+env(safe-area-inset-top))] touch:in-[body:has([role=dialog])]:bottom-auto">
          <output
            class="max-w-sm rounded-lg bg-foreground px-3.5 py-2.5 text-xs font-medium text-background shadow-popover"
            aria-live="polite"
          >
            {props.children}
          </output>
        </div>
      </Portal>
    </Show>
  );
}

export default Toast;
