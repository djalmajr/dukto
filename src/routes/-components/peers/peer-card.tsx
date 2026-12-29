import {
  For,
  Index,
  type JSX,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
  untrack,
} from "solid-js";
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
import { createMenuHistory } from "~/helpers/menu-history";
import { nativeErrorKey } from "~/helpers/native-error";
import { formatDeviceHostname } from "~/utils/device-hostname";
import { formatBytes, formatProgress } from "~/utils/format";
import { stopTapThrough } from "~/utils/tap-through";
import CarbonCheckmark from "~icons/carbon/checkmark";
import CarbonChevronDown from "~icons/carbon/chevron-down";
import CarbonChevronUp from "~icons/carbon/chevron-up";
import CarbonDocument from "~icons/carbon/document";
import CarbonDocumentAdd from "~icons/carbon/document-add";
import CarbonFolder from "~icons/carbon/folder";
import CarbonFolderAdd from "~icons/carbon/folder-add";
import CarbonImage from "~icons/carbon/image";
import CarbonLogout from "~icons/carbon/logout";
import CarbonOverflowMenuVertical from "~icons/carbon/overflow-menu-vertical";
import { followTransfers, isBoxOpen, isCardCollapsed, toggleBox, toggleCard } from "./card-state";
import { keepFocus } from "./keep-focus";
import { createSteadyTap } from "./steady-tap";
import {
  type CardSummary,
  cardSummary,
  itemPercent,
  transferNames,
  transferText,
  transferTitle,
} from "./transfer-summary";

/** How long the last speed stays on the screen after the bytes stop coming. */
const STALLED_AFTER_MS = 5_000;

/** Shared by all the cards, because a box that collapses also moves the cards below. */
const steadyTap = createSteadyTap(window);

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
  /** More items may still come, so their number is not the total. */
  itemsPartial?: boolean;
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
  /** Opens the folder with the received files. Fails when it cannot. */
  onOpenFolder?: () => Promise<unknown>;
}

function PeerIdentity(props: {
  badge?: string;
  badgeTitle?: string;
  dropHighlight?: boolean;
  peer: PeerCardProps["peer"];
  /** Takes the place of the hostname in a collapsed card. */
  summary?: CardSummary;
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
            <Show
              when={props.summary}
              fallback={
                <p class="truncate text-xs text-muted-foreground">
                  {formatDeviceHostname(props.peer.hostname)}
                </p>
              }
            >
              {(summary) => (
                <p
                  class="line-clamp-2 text-xs tabular-nums"
                  classList={{
                    "text-error-foreground": summary().tone === "error",
                    "text-foreground": summary().tone === "running",
                    "text-success-foreground": summary().tone === "success",
                  }}
                >
                  {/* The percentage stays out, or a screen reader would read each step. */}
                  <output>{summary().text}</output>
                  <Show when={summary().percent !== undefined}> &middot; {summary().percent}%</Show>
                </p>
              )}
            </Show>
          }
        >
          <p class="truncate text-xs text-drop-target-foreground">{t("dropFilesToSend")}</p>
        </Show>
      </div>
    </>
  );
}

function ProgressBar(props: {
  direction: "send" | "receive" | "both";
  percent: number;
  waiting: boolean;
}) {
  return (
    <Show
      when={!props.waiting}
      fallback={<div class="h-1 bg-transfer-send/40 motion-safe:animate-pulse" data-total-bar />}
    >
      <div class="h-1 bg-border" data-total-bar>
        <div
          class="h-full motion-safe:transition-[width] motion-safe:duration-300"
          classList={{
            "bg-primary": props.direction === "both",
            "bg-transfer-receive": props.direction === "receive",
            "bg-transfer-send": props.direction === "send",
          }}
          style={{ width: `${Math.min(props.percent, 100)}%` }}
        />
      </div>
    </Show>
  );
}

function TransferItem(props: { item: TransferItemSlot; slot: TransferSlot }) {
  const detail = () => {
    if (props.item.completed) return formatBytes(props.item.bytes_total);
    if (props.slot.status === "error")
      return t(props.slot.direction === "send" ? "itemNotSent" : "itemNotReceived");
    return props.item.bytes_sent > 0 ? `${itemPercent(props.item)}%` : t("itemWaiting");
  };

  return (
    <li class="flex items-center gap-2" data-transfer-item-id={props.item.item_id}>
      <Show
        when={props.item.kind === "Directory"}
        fallback={<CarbonDocument aria-hidden="true" class="size-4 shrink-0" />}
      >
        <CarbonFolder aria-hidden="true" class="size-4 shrink-0" />
      </Show>
      <span class="min-w-0 flex-1 truncate font-medium text-foreground" title={props.item.name}>
        {props.item.name}
      </span>
      <span
        class="shrink-0 tabular-nums"
        role="progressbar"
        tabIndex={-1}
        aria-label={props.item.name}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={itemPercent(props.item)}
        aria-valuetext={detail()}
      >
        {detail()}
      </span>
      <Show when={props.item.completed}>
        <CarbonCheckmark aria-hidden="true" class="size-4 shrink-0 text-success-foreground" />
      </Show>
    </li>
  );
}

function TransferRow(props: {
  slot: TransferSlot;
  open: boolean;
  /** Tells this transfer from the others of the card, when there are any. */
  name?: string;
  onToggle: () => void;
  onAbort?: () => void;
  onDismiss?: () => void;
  onRetry?: () => void;
  onOpenFolder?: () => Promise<unknown>;
}) {
  const isWaiting = () => props.slot.status === "waiting_approval";
  const isActive = () => props.slot.status === "active";
  const isRunning = () => isWaiting() || isActive();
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
  const [folderFailed, setFolderFailed] = createSignal(false);
  const openFolder = async () => {
    setFolderFailed(false);
    try {
      await props.onOpenFolder?.();
    } catch {
      setFolderFailed(true);
    }
  };

  const numbers = () => {
    if (!isActive()) return formatBytes(props.slot.bytesTotal);
    const progress = formatProgress(props.slot.bytesSent, props.slot.bytesTotal);
    const speed = !props.slot.silent && !stalled() && props.slot.speed;
    return speed ? `${progress} \u00b7 ${speed}` : progress;
  };
  const actionName = (action: string) => (props.name ? `${action}: ${props.name}` : undefined);

  return (
    <div class="overflow-hidden rounded-lg bg-muted" data-transfer-id={props.slot.id}>
      <div class="relative flex items-center gap-3 p-3">
        <div class="min-w-0 flex-1">
          <p
            class="line-clamp-2 text-sm font-medium leading-5"
            classList={{
              "text-foreground": isRunning(),
              "text-success-foreground": isDone(),
              "text-error-foreground": isError(),
            }}
          >
            {/* The numbers stay out, or a screen reader would read them at every change. */}
            <output>{transferTitle(props.slot)}</output>
          </p>
          <Show
            when={isError()}
            fallback={
              <p class="truncate text-xs tabular-nums text-muted-foreground">{numbers()}</p>
            }
          >
            <Show when={props.slot.errorMsg}>
              <p class="text-xs text-muted-foreground" classList={{ truncate: !props.open }}>
                {t(nativeErrorKey(props.slot.errorMsg, "transferFailed"))}
              </p>
            </Show>
          </Show>
        </div>
        <Show
          when={props.open}
          fallback={
            <CarbonChevronDown aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
          }
        >
          <CarbonChevronUp aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
        </Show>
        {/* Covers the row, because a button would hide the live region inside it. */}
        <Button
          variant="ghost"
          class="absolute inset-0 h-auto rounded-lg p-0 hover:bg-muted-foreground/5 focus-visible:ring-inset focus-visible:ring-offset-0 touch:h-auto touch:p-0"
          aria-expanded={props.open}
          aria-label={props.name ?? transferText(props.slot)}
          data-transfer-toggle
          onClick={props.onToggle}
        />
      </div>
      <Show when={isRunning()}>
        <ProgressBar
          direction={props.slot.direction}
          percent={props.slot.percent}
          waiting={isWaiting()}
        />
      </Show>
      <Show when={props.open}>
        <div class="space-y-3 p-3" classList={{ "border-t border-border": !isRunning() }}>
          <Show when={!isWaiting()}>
            <Show
              when={props.slot.items?.length}
              fallback={
                <Show when={props.slot.direction === "send" && props.slot.itemNames?.length}>
                  <ul class="max-h-52 space-y-2.5 overflow-y-auto text-xs text-muted-foreground">
                    <For each={props.slot.itemNames}>
                      {(name) => (
                        <li class="flex items-center gap-2">
                          <span
                            class="min-w-0 flex-1 truncate font-medium text-foreground"
                            title={name}
                          >
                            {name}
                          </span>
                          <Show when={isError()}>
                            <span class="shrink-0">{t("itemNotSent")}</span>
                          </Show>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              }
            >
              <ul class="max-h-52 space-y-2.5 overflow-y-auto text-xs text-muted-foreground">
                {/* By position, because each change of an item is another object. */}
                <Index each={props.slot.items}>
                  {(item) => <TransferItem item={item()} slot={props.slot} />}
                </Index>
              </ul>
            </Show>
          </Show>
          <Show
            when={!props.slot.items?.length && props.slot.direction === "receive" && isActive()}
          >
            <p aria-live="polite" class="min-h-4 break-all text-xs text-muted-foreground">
              {props.slot.currentItemName ?? ""}
            </p>
          </Show>
          <Show
            when={isRunning()}
            fallback={
              <div class="flex gap-2">
                <Button
                  variant="outline"
                  class="flex-1 touch:px-2"
                  aria-label={actionName(t("dismiss"))}
                  data-transfer-dismiss
                  onClick={() => props.onDismiss?.()}
                >
                  {t("dismiss")}
                </Button>
                <Show when={isDone() && props.slot.direction === "receive" && props.onOpenFolder}>
                  <Button
                    variant="outline"
                    class="flex-1 touch:px-2"
                    aria-label={actionName(t("openFolder"))}
                    onClick={() => void openFolder()}
                  >
                    {t("openFolder")}
                  </Button>
                </Show>
                <Show when={isError() && props.slot.retryable && props.onRetry}>
                  <Button
                    variant="outline"
                    class="flex-1 touch:px-2"
                    aria-label={actionName(t("retryTransfer"))}
                    data-transfer-retry
                    onClick={() => props.onRetry?.()}
                  >
                    {t("retryTransfer")}
                  </Button>
                </Show>
              </div>
            }
          >
            <Button
              variant="outline"
              class="w-full"
              aria-label={actionName(t("cancel"))}
              data-transfer-abort
              onClick={() => props.onAbort?.()}
            >
              {t("cancel")}
            </Button>
          </Show>
          <Show when={folderFailed()}>
            <p role="alert" class="text-xs text-error-foreground">
              {t("destinationFolderOpenFailed")}
            </p>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function PeerActionMenuItem(props: {
  children: JSX.Element;
  disabled: boolean;
  onActivate: () => void;
  onClose: () => void;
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
        if (activated || props.disabled) return;
        // Only the click of a screen reader arrives here first, and Kobalte does not close for it.
        activate();
        setTimeout(props.onClose);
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
  // The newest is on top, and a transfer keeps its place when its state changes.
  const slots = createMemo(() => [...(props.transfers ?? [])].reverse());
  const hasAny = createMemo(() => slots().length > 0);
  const collapsed = createMemo(() => hasAny() && isCardCollapsed(props.peer.device_id));
  const summary = createMemo(() => (collapsed() ? cardSummary(slots()) : undefined));
  const finished = () => slots().filter((slot) => slot.status === "complete");
  const names = createMemo(() =>
    // The chosen files have a Cancel as well.
    slots().length > 1 || props.selectionSummary ? transferNames(slots()) : undefined,
  );
  // Only the changes that open, collapse, or move a box, and not each step of the progress.
  const states = createMemo(() => slots().map(({ id, status }) => ({ id, status })), undefined, {
    equals: (before, after) =>
      before.length === after.length &&
      before.every(({ id, status }, i) => id === after[i].id && status === after[i].status),
  });
  // A device that is found has no transfer, and must not hold back a tap.
  createEffect(
    on(states, (now, before) => {
      if (now.length > 0 || before?.length) steadyTap.changed();
    }),
  );
  createEffect(() => {
    const id = props.peer.device_id;
    const current = states();
    // A box that collapses under a finger would put another action there.
    if (steadyTap.pressing()) return;
    const focused = document.activeElement?.closest<HTMLElement>("[data-transfer-id]");
    const focusedId = card.contains(focused ?? null) ? focused?.dataset.transferId : undefined;
    if (untrack(() => followTransfers(id, current, focusedId))) steadyTap.changed();
  });
  onMount(() => {
    const stop = (event: MouseEvent) => {
      if (!steadyTap.misses(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    card.addEventListener("click", stop, true);
    onCleanup(() => card.removeEventListener("click", stop, true));
  });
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
  const isExpanded = () => !collapsed() && (hasAny() || Boolean(props.expandedContent));
  const menu = createMenuHistory(props.peer.device_id);
  let expanded: HTMLDivElement | undefined;
  const hasExpanded = createMemo(() => !collapsed() && Boolean(props.expandedContent));
  // Only the change from no chosen file to one or more reaches this, and only when Send is
  // not whole in view: scrollIntoView with "nearest" does nothing when it already is.
  // Without the Send button, nothing scrolls.
  createEffect(
    on(hasExpanded, (now, before) => {
      if (!now || before) return;
      const send = expanded?.querySelector<HTMLElement>("[data-send]");
      if (!send) return;
      send.scrollIntoView({ behavior: "instant", block: "nearest" });
    }),
  );
  const identity = () => (
    <PeerIdentity
      badge={props.badge}
      badgeTitle={props.badgeTitle}
      dropHighlight={props.dropHighlight}
      peer={props.peer}
      summary={summary()}
    />
  );

  return (
    <div
      ref={card}
      data-device-card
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
          fallback={<div class="flex min-w-0 flex-1 items-center gap-3">{identity()}</div>}
        >
          <Button
            variant="ghost"
            class="h-auto min-w-0 flex-1 justify-start gap-3 rounded-none p-0 text-left text-foreground transition-colors hover:bg-accent/50"
            onClick={props.onClick}
          >
            {identity()}
          </Button>
        </Show>
        <div
          class="flex shrink-0 items-center gap-1 touch:gap-0"
          // The touch area of the arrow already has an empty side.
          classList={{ "touch:-ml-3": hasAny() }}
        >
          <Show when={hasAny()}>
            <Button
              variant="ghost"
              size="icon"
              // On a phone, the icon goes near the menu and the touch area stays whole.
              class="text-muted-foreground touch:justify-end touch:pr-1"
              aria-expanded={!collapsed()}
              aria-label={t("transfersWith", {
                name: props.peer.display_name,
                host: formatDeviceHostname(props.peer.hostname),
              })}
              data-card-toggle
              onClick={() => toggleCard(props.peer.device_id)}
            >
              <Show when={collapsed()} fallback={<CarbonChevronUp aria-hidden="true" />}>
                <CarbonChevronDown aria-hidden="true" />
              </Show>
            </Button>
          </Show>
          <Show when={hasActions() || props.actionsDisabled}>
            <DropdownMenu
              open={menu.open()}
              onOpenChange={menu.onOpenChange}
              placement="bottom-end"
            >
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
                onClick={(event) => {
                  event.stopPropagation();
                  // A screen reader sends a click without a pointer, and Kobalte opens the menu only
                  // for the click of a finger. If it is open, a pointer has just opened it.
                  const trigger = event.currentTarget;
                  if (event.detail === 0 && trigger.getAttribute("aria-expanded") !== "true")
                    trigger.dataset.pointerType = "touch";
                }}
              >
                <CarbonOverflowMenuVertical aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuPortal>
                <DropdownMenuContent class="peer-actions-menu">
                  <Show when={props.onAddFiles}>
                    <PeerActionMenuItem
                      onClose={() => menu.onOpenChange(false)}
                      disabled={actionsUnavailable() || Boolean(props.addingDisabled)}
                      onActivate={() => act(props.onAddFiles)}
                    >
                      <CarbonDocumentAdd class="size-4" />
                      {t("addFiles")}
                    </PeerActionMenuItem>
                  </Show>
                  <Show when={props.onAddFolders}>
                    <PeerActionMenuItem
                      onClose={() => menu.onOpenChange(false)}
                      disabled={actionsUnavailable() || Boolean(props.addingDisabled)}
                      onActivate={() => act(props.onAddFolders)}
                    >
                      <CarbonFolderAdd class="size-4" />
                      {t("addFolders")}
                    </PeerActionMenuItem>
                  </Show>
                  <Show when={props.onAddMedia}>
                    <PeerActionMenuItem
                      onClose={() => menu.onOpenChange(false)}
                      disabled={actionsUnavailable() || Boolean(props.addingDisabled)}
                      onActivate={() => act(props.onAddMedia)}
                    >
                      <CarbonImage class="size-4" />
                      {t("addPhotosAndVideos")}
                    </PeerActionMenuItem>
                  </Show>
                  <Show when={props.onDisconnect}>
                    <PeerActionMenuItem
                      onClose={() => menu.onOpenChange(false)}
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
      </div>
      <div class="sr-only" aria-live="polite">
        {props.selectionSummary}
      </div>
      <Show when={summary()?.bar}>{(bar) => <ProgressBar {...bar()} />}</Show>
      <Show when={!collapsed() && props.expandedContent}>
        <div ref={expanded} class="px-3.5" classList={{ "pb-2": hasAny(), "pb-3.5": !hasAny() }}>
          {props.expandedContent}
        </div>
      </Show>
      <Show when={hasAny() && !collapsed()}>
        <div class="space-y-2 px-3.5 pb-3.5">
          <For each={states().map(({ id }) => id)}>
            {(id) => (
              <Show when={slots().find((slot) => slot.id === id)}>
                {(slot) => (
                  <TransferRow
                    slot={slot()}
                    open={isBoxOpen(props.peer.device_id, id)}
                    name={names()?.get(id)}
                    onToggle={() => toggleBox(props.peer.device_id, slot())}
                    onAbort={() => props.onAbortTransfer?.(id)}
                    onDismiss={() => props.onDismissTransfer?.(id)}
                    onRetry={props.onRetryTransfer ? () => props.onRetryTransfer?.(id) : undefined}
                    onOpenFolder={props.onOpenFolder}
                  />
                )}
              </Show>
            )}
          </For>
          <Show when={finished().length > 1}>
            <Button
              variant="outline"
              class="w-full"
              data-dismiss-all
              onClick={() => {
                for (const { id } of finished()) props.onDismissTransfer?.(id);
              }}
            >
              {t("dismissAll")}
            </Button>
          </Show>
        </div>
      </Show>
    </div>
  );
}

export default PeerCard;
