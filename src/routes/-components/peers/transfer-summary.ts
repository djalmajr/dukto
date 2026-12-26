import { t } from "~/helpers/i18n";
import type { TransferItemSlot, TransferSlot } from "./peer-card";

const isRunning = (slot: TransferSlot) =>
  slot.status === "active" || slot.status === "waiting_approval";

/** The state of a transfer in words, without the arrow of its direction. */
export function transferText(slot: TransferSlot): string {
  const sends = slot.direction === "send";
  if (slot.status === "waiting_approval") return t("waitingForApproval");
  if (slot.status === "active" && slot.silent) return t("noAnswer");
  const items = slot.items ?? [];
  // Until the list is whole, its length would be a wrong total and change with each item.
  const count = slot.itemsPartial ? 0 : items.length;
  const noun = items.some((item) => item.kind === "Directory") ? "Items" : "Files";
  if (slot.status === "active") {
    if (count === 0) return t(sends ? "sending" : "receiving");
    return t(`${sends ? "sending" : "receiving"}${noun}`, { count });
  }
  if (slot.status === "complete") {
    if (count === 0) return t(sends ? "sent" : "received");
    return t(`all${noun}${sends ? "Sent" : "Received"}`, { count });
  }
  const done = items.filter((item) => item.completed).length;
  // With every item done, only the end of the transfer failed, and "2 of 2" would look like a success.
  if (count === 0 || done === 0 || done === count) return t("failed");
  return t(`some${noun}${sends ? "Sent" : "Received"}`, { count, done });
}

export function transferTitle(slot: TransferSlot): string {
  return `${slot.direction === "send" ? "\u2191" : "\u2193"} ${transferText(slot)}`;
}

/** Tells the transfers of a card apart by their state and first item, for the names of buttons. */
export function transferNames(slots: TransferSlot[]): Map<string, string> {
  const names = new Map<string, string>();
  const used = new Map<string, number>();
  for (const slot of slots) {
    const first = slot.items?.[0]?.name ?? slot.itemNames?.[0] ?? slot.currentItemName;
    const name = first ? `${transferText(slot)}, ${first}` : transferText(slot);
    const times = (used.get(name) ?? 0) + 1;
    used.set(name, times);
    names.set(slot.id, times > 1 ? `${name} (${times})` : name);
  }
  return names;
}

export function itemPercent(item: TransferItemSlot): number {
  if (item.completed) return 100;
  if (item.bytes_total <= 0) return 0;
  return Math.min(Math.floor((item.bytes_sent / item.bytes_total) * 100), 100);
}

export interface CardSummary {
  text: string;
  tone: "error" | "running" | "success";
  /** How far the running transfers are, when it goes with the text. */
  percent?: number;
  /** The bar of the running transfers. */
  bar?: { direction: "send" | "receive" | "both"; percent: number; waiting: boolean };
}

/** What a collapsed card says about its transfers: a failure first, then what still runs. */
export function cardSummary(slots: TransferSlot[]): CardSummary | undefined {
  if (slots.length === 0) return undefined;
  const failed = slots.filter((slot) => slot.status === "error").length;
  const running = slots.filter(isRunning);
  const waiting = running.every((slot) => slot.status === "waiting_approval");
  const total = running.reduce((sum, slot) => sum + slot.bytesTotal, 0);
  const sent = running.reduce((sum, slot) => sum + slot.bytesSent, 0);
  const percent = total > 0 ? Math.min(Math.floor((sent / total) * 100), 100) : 0;
  const bar = running.length > 0 && {
    direction: running.every((slot) => slot.direction === running[0].direction)
      ? running[0].direction
      : ("both" as const),
    percent,
    waiting,
  };
  const withBar = bar ? { bar } : {};

  if (failed > 0)
    return { text: t("transfersFailed", { count: failed }), tone: "error", ...withBar };
  if (running.length > 0) {
    if (running.length === 1) {
      const plain = waiting || running[0].silent;
      return {
        text: transferTitle(running[0]),
        tone: "running",
        ...(plain ? {} : { percent }),
        ...withBar,
      };
    }
    if (waiting) return { text: t("waitingForApproval"), tone: "running", ...withBar };
    return {
      text: t("transfersInProgress", { count: running.length }),
      tone: "running",
      percent,
      ...withBar,
    };
  }
  return {
    text:
      slots.length === 1
        ? transferTitle(slots[0])
        : t("transfersFinished", { count: slots.length }),
    tone: "success",
  };
}
