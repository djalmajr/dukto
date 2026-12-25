import { For, type JSX, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import PlatformIcon from "~/components/platform-icon";
import { Button } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { t } from "~/helpers/i18n";
import { nativeErrorKey } from "~/helpers/native-error";
import { formatDeviceHostname } from "~/utils/device-hostname";
import { formatBytes, formatProgress } from "~/utils/format";
import { stopTapThrough } from "~/utils/tap-through";
import CarbonClose from "~icons/carbon/close";
import CarbonDocument from "~icons/carbon/document";
import CarbonDocumentAdd from "~icons/carbon/document-add";
import CarbonFolder from "~icons/carbon/folder";
import CarbonFolderAdd from "~icons/carbon/folder-add";
import CarbonImage from "~icons/carbon/image";
import CarbonLogout from "~icons/carbon/logout";
import CarbonOverflowMenuVertical from "~icons/carbon/overflow-menu-vertical";
import CarbonRenew from "~icons/carbon/renew";
import { keepFocus } from "./keep-focus";

/** How long the last speed stays on the screen after the bytes stop coming. */
const STALLED_AFTER_MS = 5_000;

export interface TransferSlot {
  id: string;
  direction: "send" | "receive";
  status: "waiting_approval" | "active" | "complete" | "error";
  percent: number;
  bytesSent: number;
  bytesTotal: number;
  speed?: string;
  /** The other device sends nothing, so the connection may be lost. */
  silent?: boolean;
  errorMsg?: string;
  currentItemName?: string;
  itemNames?: string[];
  items?: TransferItemSlot[];
  retryable?: boolean;
}

export interface TransferItemSlot {
  item_id: string;
  name: string;
  kind: "File" | "Directory";
  size_bytes: number;
  item_count: number;
  bytes_sent: number;
  bytes_total: number;
  completed: boolean;
}

export interface PeerCardProps {
  badge?: string;
  badgeTitle?: string;
  peer: {
    device_id: string;
    display_name: string;
    hostname: string;
    platform: string;
  };
  transfers?: TransferSlot[];
  expandedContent?: JSX.Element;
  /** What a screen reader says when the chosen files of this device change. */
  selectionSummary?: string;
  headerDrag?: JSX.HTMLAttributes<HTMLDivElement>;
  dropHighlight?: boolean;
  dropTargetEnabled?: boolean;
  actionsDisabled?: boolean;
  /** Nothing can be added now, but the other actions of the menu work. */
  addingDisabled?: boolean;
  onAddFiles?: () => void;
  onAddFolders?: () => void;
  onAddMedia?: () => void;
  onClick?: () => void;
  onDisconnect?: () => void;
  onAbortTransfer?: (transferId: string) => void;
  onDismissTransfer?: (transferId: string) => void;
  onRetryTransfer?: (transferId: string) => void;
}

function PeerIdentity(props: {
  badge?: string;
  badgeTitle?: string;
  dropHighlight?: boolean;
  peer: PeerCardProps["peer"];
}) {
  return (
    <>
      <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <PlatformIcon platform={props.peer.platform} class="h-[22px] w-[22px]" />
      </span>
      <div class="min-w-0 flex-1">
        <div class="flex min-w-0 items-center gap-2">
          <p
            class="truncate text-sm font-semibold leading-5 tracking-[-0.15px]"
            title={props.peer.display_name}
          >
            {props.peer.display_name}
          </p>
          <Show when={props.badge}>
            {(badge) => (
              <span
                class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground"
                title={props.badgeTitle}
              >
                {badge()}
              </span>
            )}
          </Show>
        </div>
        <Show
          when={props.dropHighlight}
          fallback={
            <p class="truncate text-xs text-muted-foreground">
              {formatDeviceHostname(props.peer.hostname)}
            </p>
          }
        >
          <p class="truncate text-xs text-drop-target-foreground">{t("dropFilesToSend")}</p>
        </Show>
      </div>
    </>
  );
}

function TransferRow(props: {
  slot: TransferSlot;
  onAbort?: () => void;
  onDismiss?: () => void;
  onRetry?: () => void;
}) {
  const isWaiting = () => props.slot.status === "waiting_approval";
  const isActive = () => props.slot.status === "active";
  const isAborting = () => isWaiting() || isActive();
  const isSilent = () => isActive() && props.slot.silent === true;
  const isError = () => props.slot.status === "error";
  const isDone = () => props.slot.status === "complete";
  const bytesSent = createMemo(() => props.slot.bytesSent);
  const [stalled, setStalled] = createSignal(false);
  createEffect(() => {
    bytesSent();
    setStalled(false);
    const timer = setTimeout(() => setStalled(true), STALLED_AFTER_MS);
    onCleanup(() => clearTimeout(timer));
  });
  const itemPercent = (item: TransferItemSlot) => {
    if (item.completed) return 100;
    if (item.bytes_total <= 0) return 0;
    return Math.min((item.bytes_sent / item.bytes_total) * 100, 100);
  };

  const label = () => {
    const dir = props.slot.direction;
    const arrow = dir === "send" ? "\u2191" : "\u2193";
    if (isWaiting()) return `${arrow} ${t("waitingForApproval")}`;
    if (isSilent()) return `${arrow} ${t("noAnswer")}`;
    if (isActive()) return `${arrow} ${dir === "send" ? t("sending") : t("receiving")}`;
    if (isDone()) return `${arrow} ${dir === "send" ? t("sent") : t("received")}`;
    return `${arrow} ${t("failed")}`;
  };

  const itemDetail = (item: TransferItemSlot) => {
    if (item.completed) return formatBytes(item.bytes_total);
    const progress = formatProgress(item.bytes_sent, item.bytes_total);
    return item.bytes_sent > 0 ? `${progress} · ${Math.round(itemPercent(item))}%` : progress;
  };
  const barColor = () =>
    props.slot.direction === "send" ? "bg-transfer-send" : "bg-transfer-receive";
  const showItems = () => !isWaiting() && Boolean(props.slot.items?.length);

  return (
    <div class="space-y-3">
      <div class="flex h-7 items-center gap-2 text-xs">
        <span
          class="min-w-0 flex-1 truncate font-medium"
          classList={{
            "text-foreground": isAborting(),
            "text-success-foreground": isDone(),
            "text-error-foreground": isError(),
          }}
        >
          {/* The speed stays out, or a screen reader would read it at every change. */}
          <output>{label()}</output>
          <Show when={isActive() && !isSilent() && !stalled() && props.slot.speed}>
            {" "}
            &middot; {props.slot.speed}
          </Show>
        </span>
        {/* On a phone, the text about the other device needs the whole line. */}
        <Show when={!isError() && !isSilent()}>
          <span class="shrink-0 tabular-nums text-muted-foreground">
            <Show when={isActive()} fallback={formatBytes(props.slot.bytesTotal)}>
              {formatProgress(props.slot.bytesSent, props.slot.bytesTotal)}
            </Show>
          </span>
        </Show>
        <Show
          when={isAborting()}
          fallback={
            <Button
              aria-label={t("dismissTransfer")}
              title={t("dismissTransfer")}
              variant="ghost"
              size="icon-sm"
              class="pointer-events-auto text-muted-foreground"
              onClick={(e) => {
                e.stopPropagation();
                props.onDismiss?.();
              }}
            >
              <CarbonClose aria-hidden="true" />
            </Button>
          }
        >
          <Button
            variant="ghost"
            size="icon-sm"
            class="pointer-events-auto text-muted-foreground"
            data-transfer-abort
            title={t("abortTransfer")}
            aria-label={t("abortTransfer")}
            onClick={(e) => {
              e.stopPropagation();
              props.onAbort?.();
            }}
          >
            <span aria-hidden="true" class="size-2 rounded-[1px] bg-current" />
          </Button>
        </Show>
      </div>
      <Show when={isError() && props.slot.errorMsg}>
        <p class="text-xs leading-[18px] text-muted-foreground">
          {t(nativeErrorKey(props.slot.errorMsg, "transferFailed"))}
        </p>
      </Show>
      <Show
        when={showItems()}
        fallback={
          <Show
            when={!isWaiting() && props.slot.direction === "send" && props.slot.itemNames?.length}
          >
            <ul class="max-h-52 space-y-0.5 overflow-y-auto pl-4 text-xs text-muted-foreground">
              <For each={props.slot.itemNames}>
                {(name) => <li class="list-disc break-all">{name}</li>}
              </For>
            </ul>
          </Show>
        }
      >
        <ul class="max-h-52 space-y-3 overflow-y-auto text-xs text-muted-foreground">
          <For each={props.slot.items}>
            {(item) => (
              <li class="space-y-1.5" data-transfer-item-id={item.item_id}>
                <div class="flex items-center gap-2">
                  <Show
                    when={item.kind === "Directory"}
                    fallback={<CarbonDocument class="size-4 shrink-0" />}
                  >
                    <CarbonFolder class="size-4 shrink-0" />
                  </Show>
                  <span
                    class="min-w-0 flex-1 truncate font-medium text-foreground"
                    title={item.name}
                  >
                    {item.name}
                  </span>
                  <span class="shrink-0 tabular-nums">{itemDetail(item)}</span>
                </div>
                <div
                  class="h-1 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  tabIndex={-1}
                  aria-label={item.name}
                  aria-valuemin="0"
                  aria-valuemax="100"
                  aria-valuenow={itemPercent(item)}
                >
                  <div
                    class={`h-full rounded-full transition-all duration-300 ${barColor()}`}
                    style={{ width: `${itemPercent(item)}%` }}
                  />
                </div>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={!props.slot.items?.length && props.slot.direction === "receive" && isActive()}>
        <p aria-live="polite" class="min-h-4 break-all text-xs text-muted-foreground">
          {props.slot.currentItemName ?? ""}
        </p>
      </Show>
      <Show when={props.slot.retryable && props.onRetry}>
        <Button
          variant="outline"
          class="pointer-events-auto touch:w-full"
          data-transfer-retry
          onClick={(e) => {
            e.stopPropagation();
            props.onRetry?.();
          }}
        >
          <CarbonRenew aria-hidden="true" />
          {t("retryTransfer")}
        </Button>
      </Show>
      <Show when={isWaiting()}>
        <div class="h-1 rounded-full bg-transfer-send/40 motion-safe:animate-pulse" />
      </Show>
      <Show when={isActive() && !showItems()}>
        <div class="h-1 overflow-hidden rounded-full bg-muted">
          <div
            class={`h-full rounded-full transition-all duration-300 ${barColor()}`}
            style={{ width: `${Math.min(props.slot.percent, 100)}%` }}
          />
        </div>
      </Show>
    </div>
  );
}

function PeerActionMenuItem(props: {
  children: JSX.Element;
  disabled: boolean;
  onActivate: () => void;
}) {
  let activated = false;
  const activate = () => {
    if (activated || props.disabled) return;
    activated = true;
    props.onActivate();
  };

  return (
    <DropdownMenuItem
      disabled={props.disabled}
      onSelect={activate}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => {
        event.stopPropagation();
        const menu = event.currentTarget.closest("[role='menu']");
        stopTapThrough(document, (target) => menu?.contains(target as Node) ?? false);
      }}
      onClick={(event) => {
        event.stopPropagation();
        activate();
      }}
    >
      {props.children}
    </DropdownMenuItem>
  );
}

function PeerCard(props: PeerCardProps) {
  let card!: HTMLDivElement;
  keepFocus(
    () => card,
    () => returnsToActions,
  );
  const slots = () => props.transfers ?? [];
  const hasActions = () =>
    Boolean(props.onAddFiles || props.onAddFolders || props.onAddMedia || props.onDisconnect);
  const actionsUnavailable = () => props.actionsDisabled || !hasActions();
  // The menu cannot give the focus back to its button while an action runs, such as a file window.
  let returnsToActions = false;
  createEffect(() => {
    if (actionsUnavailable() || !returnsToActions) return;
    returnsToActions = false;
    if (document.activeElement === document.body)
      card.querySelector<HTMLElement>(".peer-actions-trigger")?.focus({ preventScroll: true });
  });
  const act = (action?: () => void) => {
    returnsToActions = true;
    action?.();
  };
  const hasError = () => slots().some((s) => s.status === "error");
  const hasAny = () => slots().length > 0;
  const isExpanded = () => hasAny() || Boolean(props.expandedContent);

  return (
    <div
      ref={card}
      data-peer-id={props.dropTargetEnabled === false ? undefined : props.peer.device_id}
      class="relative shrink-0 overflow-hidden rounded-xl border shadow-card transition-colors"
      classList={{
        "border-transfer-send bg-drop-target ring-1 ring-inset ring-transfer-send":
          !!props.dropHighlight,
        "bg-card": !props.dropHighlight,
        "border-failed-border": !props.dropHighlight && hasError(),
        "border-border": !props.dropHighlight && !hasError(),
      }}
    >
      <div
        {...props.headerDrag}
        class="flex w-full items-center gap-3 rounded-t-xl py-3.5 pr-2.5 pl-3.5 outline-none transition-colors touch:pr-1.5"
        classList={{
          "rounded-b-xl": !isExpanded(),
          "data-[active=true]:bg-accent": !props.dropHighlight,
          "touch-pan-y select-none cursor-grab active:cursor-grabbing":
            props.headerDrag?.tabIndex === 0,
        }}
      >
        <Show
          when={props.onClick}
          fallback={
            <div class="flex min-w-0 flex-1 items-center gap-3">
              <PeerIdentity
                badge={props.badge}
                badgeTitle={props.badgeTitle}
                dropHighlight={props.dropHighlight}
                peer={props.peer}
              />
            </div>
          }
        >
          <Button
            variant="ghost"
            class="h-auto min-w-0 flex-1 justify-start gap-3 rounded-none p-0 text-left text-foreground transition-colors hover:bg-accent/50"
            onClick={props.onClick}
          >
            <PeerIdentity
              badge={props.badge}
              badgeTitle={props.badgeTitle}
              dropHighlight={props.dropHighlight}
              peer={props.peer}
            />
          </Button>
        </Show>
        <Show when={hasActions() || props.actionsDisabled}>
          <DropdownMenu placement="bottom-end">
            <DropdownMenuTrigger
              as={Button}
              variant="ghost"
              size="icon"
              disabled={actionsUnavailable()}
              class="peer-actions-trigger text-muted-foreground"
              aria-label={t("hostActions", {
                name: props.peer.display_name,
                host: formatDeviceHostname(props.peer.hostname),
              })}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <CarbonOverflowMenuVertical aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuPortal>
              <DropdownMenuContent class="peer-actions-menu">
                <Show when={props.onAddFiles}>
                  <PeerActionMenuItem
                    disabled={actionsUnavailable() || Boolean(props.addingDisabled)}
                    onActivate={() => act(props.onAddFiles)}
                  >
                    <CarbonDocumentAdd class="size-4" />
                    {t("addFiles")}
                  </PeerActionMenuItem>
                </Show>
                <Show when={props.onAddFolders}>
                  <PeerActionMenuItem
                    disabled={actionsUnavailable() || Boolean(props.addingDisabled)}
                    onActivate={() => act(props.onAddFolders)}
                  >
                    <CarbonFolderAdd class="size-4" />
                    {t("addFolders")}
                  </PeerActionMenuItem>
                </Show>
                <Show when={props.onAddMedia}>
                  <PeerActionMenuItem
                    disabled={actionsUnavailable() || Boolean(props.addingDisabled)}
                    onActivate={() => act(props.onAddMedia)}
                  >
                    <CarbonImage class="size-4" />
                    {t("addPhotosAndVideos")}
                  </PeerActionMenuItem>
                </Show>
                <Show when={props.onDisconnect}>
                  <PeerActionMenuItem
                    disabled={actionsUnavailable()}
                    onActivate={() => act(props.onDisconnect)}
                  >
                    <CarbonLogout class="size-4" />
                    {t("disconnectInternetSession")}
                  </PeerActionMenuItem>
                </Show>
              </DropdownMenuContent>
            </DropdownMenuPortal>
          </DropdownMenu>
        </Show>
      </div>
      <div class="sr-only" aria-live="polite">
        {props.selectionSummary}
      </div>
      <Show when={hasAny()}>
        <div class="space-y-4 px-3.5 pb-3.5">
          <For each={slots().map((slot) => slot.id)}>
            {(id) => (
              <Show when={slots().find((slot) => slot.id === id)}>
                {(slot) => (
                  <TransferRow
                    slot={slot()}
                    onAbort={() => props.onAbortTransfer?.(id)}
                    onDismiss={() => props.onDismissTransfer?.(id)}
                    onRetry={props.onRetryTransfer ? () => props.onRetryTransfer?.(id) : undefined}
                  />
                )}
              </Show>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.expandedContent}>
        <div class="px-3.5 pb-3.5">{props.expandedContent}</div>
      </Show>
    </div>
  );
}

export default PeerCard;
