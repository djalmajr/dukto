import * as DialogPrimitive from "@kobalte/core/dialog";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import type { Component, ComponentProps, JSX, ValidComponent } from "solid-js";
import { Show, splitProps } from "solid-js";
import { Button } from "~/components/ui/button";
import {
  focusLastControl,
  keepFocus,
  rememberFocus,
  restoreFocus,
} from "~/components/ui/dialog-focus";
import { PressGuard } from "~/components/ui/press-guard";
import { t } from "~/helpers/i18n";
import { cn } from "~/utils/cn";
import CarbonClose from "~icons/carbon/close";

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal: Component<DialogPrimitive.DialogPortalProps> = (props) => {
  const [, rest] = splitProps(props, ["children"]);
  return (
    <DialogPrimitive.Portal {...rest}>
      <div class="fixed inset-0 z-50 flex items-start justify-center sm:items-center">
        {props.children}
      </div>
    </DialogPrimitive.Portal>
  );
};

type DialogContentProps<T extends ValidComponent = "div"> =
  DialogPrimitive.DialogContentProps<T> & {
    class?: string | undefined;
    children?: JSX.Element;
    mountId?: string;
    showCloseButton?: boolean;
  };

/**
 * On phones every dialog is a sheet that rises from the bottom edge. The surface continues behind
 * the on-screen keyboard, with its content above it. Only an open sheet has the animation: Kobalte
 * keeps a closed one on the page until its animation ends, also when it has not been drawn yet.
 */
const sheetClass =
  "touch:inset-x-0 touch:top-auto touch:bottom-0 touch:mx-auto touch:w-full touch:max-w-[640px] touch:translate-x-0 touch:translate-y-0 touch:gap-5 touch:rounded-b-none touch:rounded-t-[20px] touch:border-x-0 touch:border-b-0 touch:pt-2.5 touch:pb-[max(1.5rem,calc(0.5rem+env(safe-area-inset-bottom)),calc(1rem+var(--keyboard-inset,0px)))] touch:scroll-pb-[calc(1rem+var(--keyboard-inset,0px))] touch:max-h-[calc(100dvh-env(safe-area-inset-top)-1rem)] touch:motion-safe:data-expanded:animate-[sheet-in_0.25s_ease-out]";

const DISMISS_DISTANCE = 72;

/** Closes the sheet when it is dragged down. */
function SheetHandle(props: { draggable: boolean }) {
  const dialog = DialogPrimitive.useDialogContext();
  let startY: number | undefined;
  const sheet = (event: PointerEvent) =>
    (event.currentTarget as HTMLElement).closest<HTMLElement>("[role=dialog]");
  const move = (event: PointerEvent) => {
    const element = sheet(event);
    if (startY === undefined || !element) return;
    element.style.translate = `0 ${Math.max(0, event.clientY - startY)}px`;
  };
  const release = (event: PointerEvent) => {
    if (startY === undefined) return;
    const distance = event.clientY - startY;
    startY = undefined;
    if (event.type === "pointerup" && distance > DISMISS_DISTANCE) dialog.close();
    sheet(event)?.style.removeProperty("translate");
  };
  return (
    <div
      aria-hidden="true"
      class="-mx-5 -my-2.5 hidden touch-none justify-center py-2.5 touch:flex"
      onPointerDown={(event) => {
        if (!props.draggable) return;
        startY = event.clientY;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
    >
      <span class="h-[5px] w-9 rounded-full bg-border" />
    </div>
  );
}

const DialogContent = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, DialogContentProps<T>>,
) => {
  const [local, rest] = splitProps(props as DialogContentProps, [
    "class",
    "children",
    "mountId",
    "showCloseButton",
  ]);
  const mountEl = () =>
    local.mountId ? (document.getElementById(local.mountId) ?? undefined) : undefined;
  const isContained = () => !!mountEl();
  let stopKeepingFocus: (() => void) | undefined;

  return (
    <DialogPrimitive.Portal mount={mountEl()}>
      <div
        class={cn(
          "inset-0 z-50 flex items-start justify-center sm:items-center",
          isContained() ? "absolute" : "fixed",
        )}
      >
        <DialogPrimitive.Overlay
          class={cn(
            "inset-0 z-50 bg-black/40 backdrop-blur-[1px] data-expanded:animate-in data-closed:animate-out data-[closed]:fade-out-0 data-[expanded]:fade-in-0",
            isContained() ? "absolute" : "fixed",
          )}
        />
        <DialogPrimitive.Content
          class={cn(
            "z-50 grid w-full grid-cols-[minmax(0,1fr)] max-w-lg gap-4 overflow-y-auto rounded-xl border bg-background p-5 text-foreground shadow-dialog outline-none",
            isContained()
              ? "absolute left-1/2 top-1/2 max-h-full -translate-x-1/2 -translate-y-1/2"
              : "fixed left-1/2 top-[calc(50%+var(--dialog-top)/2)] max-h-[calc(100dvh-var(--dialog-top)-2rem)] -translate-x-1/2 -translate-y-1/2",
            sheetClass,
            local.class,
          )}
          // Focus the dialog, not its first control, so phones do not open the keyboard.
          onOpenAutoFocus={(event: Event) => {
            event.preventDefault();
            const dialog = event.target as HTMLElement;
            rememberFocus(dialog);
            // A dialog below still holds the focus until the current update ends.
            queueMicrotask(() => dialog.focus());
            stopKeepingFocus = keepFocus(dialog);
          }}
          // These dialogs have no trigger, so Kobalte does not know where the focus was.
          onCloseAutoFocus={(event: Event) => {
            stopKeepingFocus?.();
            // Kobalte prevents the event when something else, such as another dialog, has the focus.
            if (!event.defaultPrevented) restoreFocus(event.target as HTMLElement);
          }}
          // Kobalte only goes round from the first control, not from the dialog itself.
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key !== "Tab" || !event.shiftKey || event.target !== event.currentTarget)
              return;
            event.preventDefault();
            focusLastControl(event.currentTarget as HTMLElement);
          }}
          {...rest}
        >
          <PressGuard />
          <SheetHandle draggable={local.showCloseButton ?? true} />
          {local.children}
          <Show when={local.showCloseButton ?? true}>
            <DialogPrimitive.CloseButton
              aria-label={t("close")}
              as={Button}
              variant="ghost"
              size="icon"
              // The glyph fills half of its box, so the box is larger to match the other icons.
              class="absolute right-5 top-5 text-muted-foreground touch:right-3 touch:top-[27px] touch:[&_svg]:size-7"
            >
              <CarbonClose aria-hidden="true" />
            </DialogPrimitive.CloseButton>
          </Show>
        </DialogPrimitive.Content>
      </div>
    </DialogPrimitive.Portal>
  );
};

const DialogHeader: Component<ComponentProps<"div">> = (props) => {
  const [, rest] = splitProps(props, ["class"]);
  return <div class={cn("flex flex-col gap-1 pr-10 text-left", props.class)} {...rest} />;
};

const DialogFooter: Component<ComponentProps<"div">> = (props) => {
  const [, rest] = splitProps(props, ["class"]);
  return <div class={cn("flex justify-end gap-2", props.class)} {...rest} />;
};

type DialogTitleProps<T extends ValidComponent = "h2"> = DialogPrimitive.DialogTitleProps<T> & {
  class?: string | undefined;
};

const DialogTitle = <T extends ValidComponent = "h2">(
  props: PolymorphicProps<T, DialogTitleProps<T>>,
) => {
  const [, rest] = splitProps(props as DialogTitleProps, ["class"]);
  return (
    <DialogPrimitive.Title
      class={cn("text-base font-semibold leading-[22px]", props.class)}
      {...rest}
    />
  );
};

type DialogDescriptionProps<T extends ValidComponent = "p"> =
  DialogPrimitive.DialogDescriptionProps<T> & {
    class?: string | undefined;
  };

const DialogDescription = <T extends ValidComponent = "p">(
  props: PolymorphicProps<T, DialogDescriptionProps<T>>,
) => {
  const [, rest] = splitProps(props as DialogDescriptionProps, ["class"]);
  return (
    <DialogPrimitive.Description
      class={cn(
        "text-xs leading-[18px] text-muted-foreground touch:text-sm touch:leading-5",
        props.class,
      )}
      {...rest}
    />
  );
};

export {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
