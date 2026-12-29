import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import * as SwitchPrimitive from "@kobalte/core/switch";
import type { ValidComponent } from "solid-js";
import { splitProps } from "solid-js";
import { cn } from "~/utils/cn";

type SwitchProps<T extends ValidComponent = "div"> = SwitchPrimitive.SwitchRootProps<T> & {
  class?: string | undefined;
};

const Switch = <T extends ValidComponent = "div">(props: PolymorphicProps<T, SwitchProps<T>>) => {
  const [, rest] = splitProps(props as SwitchProps, ["class"]);
  return (
    <SwitchPrimitive.Root
      class={cn("relative flex items-center justify-between gap-3", props.class)}
      {...rest}
    />
  );
};

type SwitchControlProps<T extends ValidComponent = "div"> =
  SwitchPrimitive.SwitchControlProps<T> & {
    class?: string | undefined;
    /** Announces the switch as unavailable without taking the focus away from it. */
    busy?: boolean | undefined;
  };

/** The track and the thumb, with the native input that receives the focus. */
const SwitchControl = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, SwitchControlProps<T>>,
) => {
  const [, rest] = splitProps(props as SwitchControlProps, ["class", "busy"]);
  return (
    <>
      <SwitchPrimitive.Input
        class="peer"
        // An `undefined` value would replace the one that Kobalte sets on a disabled switch.
        {...(props.busy ? { "aria-disabled": true } : {})}
      />
      <SwitchPrimitive.Control
        class={cn(
          "inline-flex h-4.5 w-8 shrink-0 items-center rounded-sm bg-muted-foreground p-0.5 ring-offset-background motion-safe:transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 data-[checked]:bg-primary data-[disabled]:opacity-50 data-[readonly]:opacity-50",
          props.class,
        )}
        {...rest}
      >
        <SwitchPrimitive.Thumb class="size-3.5 rounded-xs bg-background motion-safe:transition-transform data-[checked]:translate-x-3.5" />
      </SwitchPrimitive.Control>
    </>
  );
};

type SwitchLabelProps<T extends ValidComponent = "label"> = SwitchPrimitive.SwitchLabelProps<T> & {
  class?: string | undefined;
};

/** Covers the whole row, so that a tap anywhere on it moves the switch. */
const SwitchLabel = <T extends ValidComponent = "label">(
  props: PolymorphicProps<T, SwitchLabelProps<T>>,
) => {
  const [, rest] = splitProps(props as SwitchLabelProps, ["class"]);
  return (
    <SwitchPrimitive.Label
      class={cn("after:absolute after:inset-0 after:content-['']", props.class)}
      {...rest}
    />
  );
};

const SwitchDescription = SwitchPrimitive.Description;

export { Switch, SwitchControl, SwitchDescription, SwitchLabel };
