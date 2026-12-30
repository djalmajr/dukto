import { For, Show, createEffect, createSignal } from "solid-js";
import { Button } from "~/components/ui/button";
import { t } from "~/helpers/i18n";
import { formatBytes, sortFileItems } from "~/utils/format";
import CarbonClose from "~icons/carbon/close";
import CarbonDocument from "~icons/carbon/document";
import CarbonFolder from "~icons/carbon/folder";

export interface FileItem {
  name: string;
  path: string;
  size: number;
  is_dir: boolean;
}

interface SendPreviewProps {
  files: FileItem[];
  onConfirm: () => void;
  onCancel: () => void;
  onRemoveFile?: (path: string) => void;
  /** Why Send waits. Absent on a local-network card, where Send works during a transfer. */
  disabledReason?: string;
}

/** The number of chosen items and their total size, or nothing when there are none. */
export function selectionSummary(files: FileItem[]): string {
  if (files.length === 0) return "";
  const size = files.reduce((sum, file) => sum + file.size, 0);
  return `${t("items", { count: files.length })} · ${formatBytes(size)}`;
}

function SendPreview(props: SendPreviewProps) {
  const sorted = () => sortFileItems(props.files);
  const isDisabled = () => Boolean(props.disabledReason);
  const [sendFocused, setSendFocused] = createSignal(false);
  let root: HTMLDivElement | undefined;
  // Disabling the focused Send would drop the focus to the page. Move it to Cancel instead;
  // when Send becomes active again, the focus stays where it is.
  createEffect(() => {
    if (!isDisabled() || !sendFocused()) return;
    setSendFocused(false);
    root?.querySelector<HTMLElement>("[data-cancel]")?.focus({ preventScroll: true });
  });

  return (
    <div ref={root} class="space-y-3">
      <div class="overflow-hidden rounded-lg border border-border">
        <p class="border-b border-border bg-muted px-3 py-2 text-xs font-medium text-muted-foreground">
          {selectionSummary(props.files)}
        </p>
        <ul class="max-h-52 divide-y divide-border overflow-y-auto overflow-x-hidden">
          <For each={sorted()}>
            {(file) => (
              <li class="flex h-9 items-center gap-2.5 pr-2 pl-3 touch:h-12 touch:pr-1">
                <Show
                  when={file.is_dir}
                  fallback={<CarbonDocument class="size-4 shrink-0 text-muted-foreground" />}
                >
                  <CarbonFolder class="size-4 shrink-0 text-muted-foreground" />
                </Show>
                <span class="min-w-0 flex-1 truncate text-xs touch:text-sm" title={file.name}>
                  {file.name}
                </span>
                <span class="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatBytes(file.size)}
                </span>
                {props.onRemoveFile && (
                  <Button
                    variant="ghost"
                    size="icon"
                    class="text-muted-foreground"
                    data-remove-file=""
                    onClick={() => props.onRemoveFile?.(file.path)}
                    title={t("remove")}
                    aria-label={t("removeFile", { name: file.name })}
                  >
                    <CarbonClose aria-hidden="true" />
                  </Button>
                )}
              </li>
            )}
          </For>
        </ul>
      </div>
      <div>
        {/* Always on the page, because a live region that arrives with its text may not be read. */}
        <div aria-live="polite">
          <Show when={props.disabledReason}>
            <p
              id="send-waiting-reason"
              class="mb-3 text-xs leading-[18px] text-muted-foreground touch:text-sm"
            >
              {props.disabledReason}
            </p>
          </Show>
        </div>
        <div class="flex gap-2">
          <Button variant="outline" class="flex-1" data-cancel="" onClick={props.onCancel}>
            {t("cancel")}
          </Button>
          <Button
            class="flex-1"
            data-send=""
            disabled={isDisabled()}
            aria-describedby={props.disabledReason ? "send-waiting-reason" : undefined}
            onFocus={() => setSendFocused(true)}
            onBlur={() => {
              if (!isDisabled()) setSendFocused(false);
            }}
            onClick={props.onConfirm}
          >
            {t("send")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default SendPreview;
