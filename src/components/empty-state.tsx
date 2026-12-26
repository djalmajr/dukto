import type { JSX } from "solid-js";
import PlatformIcon from "~/components/platform-icon";

interface EmptyStateProps {
  title: string;
  description?: string;
  /** What the person can do about it, below the texts. */
  children?: JSX.Element;
}

function EmptyState(props: EmptyStateProps) {
  return (
    <div class="flex flex-col items-center gap-4 text-center">
      <div aria-hidden="true" class="relative size-36 shrink-0">
        <span class="absolute inset-0 rounded-full border border-border" />
        <span class="absolute inset-5 rounded-full border border-border" />
        <span class="absolute inset-10 flex items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
          <PlatformIcon platform="unknown" class="size-7" />
        </span>
        <span class="absolute top-[34px] left-5 size-2 rounded-full bg-transfer-send" />
        <span class="absolute top-5 left-28 size-2 rounded-full bg-transfer-receive" />
        <span class="absolute top-28 left-[106px] size-2 rounded-full bg-muted-foreground" />
      </div>
      <div class="flex max-w-[300px] flex-col gap-1.5">
        <p class="text-base leading-[22px] font-semibold text-foreground">{props.title}</p>
        {props.description && (
          <p class="text-sm leading-5 text-muted-foreground">{props.description}</p>
        )}
      </div>
      {props.children}
    </div>
  );
}

export default EmptyState;
