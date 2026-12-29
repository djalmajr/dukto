import { createStore, produce } from "solid-js/store";
import type { TransferSlot } from "./peer-card";

type TransferState = Pick<TransferSlot, "id" | "status">;

interface Box {
  open: boolean;
  /** The person opened or collapsed it, so it no longer collapses by itself. */
  byHand: boolean;
  status: TransferSlot["status"];
}

interface Card {
  collapsed: boolean;
  boxes: Record<string, Box>;
}

/**
 * What is open, by device. It is not in the card, because a card that loses its internet connection
 * leaves its place and comes back in the list.
 */
const [cards, setCards] = createStore<Record<string, Card>>({});

export function isCardCollapsed(deviceId: string): boolean {
  return cards[deviceId]?.collapsed ?? false;
}

export function isBoxOpen(deviceId: string, transferId: string): boolean {
  return cards[deviceId]?.boxes[transferId]?.open ?? true;
}

function change(deviceId: string, action: (card: Card) => void) {
  setCards(
    produce((state) => {
      state[deviceId] ??= { collapsed: false, boxes: {} };
      action(state[deviceId]);
    }),
  );
}

export function toggleCard(deviceId: string) {
  change(deviceId, (card) => {
    card.collapsed = !card.collapsed;
  });
}

/** The person chose files for the device and needs to see Send. */
export function openCard(deviceId: string) {
  if (isCardCollapsed(deviceId)) toggleCard(deviceId);
}

export function toggleBox(deviceId: string, { id, status }: TransferState) {
  change(deviceId, ({ boxes }) => {
    boxes[id] = {
      open: !(boxes[id]?.open ?? true),
      byHand: true,
      status: boxes[id]?.status ?? status,
    };
  });
}

/**
 * Follows the transfers of a device. One that completes collapses the others that completed before,
 * except those that the person changed and the one with the focus. One that fails opens. Returns
 * whether a box opened or collapsed.
 */
export function followTransfers(
  deviceId: string,
  transfers: TransferState[],
  focusedId?: string,
): boolean {
  if (transfers.length === 0) {
    if (cards[deviceId])
      setCards(
        produce((state) => {
          delete state[deviceId];
        }),
      );
    return false;
  }
  let moved = false;
  change(deviceId, (card) => {
    const before = card.boxes;
    // All the transfers that it knew are gone, so this is a new start.
    const known = Object.keys(before);
    if (known.length > 0 && !transfers.some(({ id }) => before[id])) card.collapsed = false;

    const changed = (status: TransferState["status"]) =>
      transfers.filter((slot) => slot.status === status && before[slot.id]?.status !== status);
    const completed = new Set(changed("complete").map(({ id }) => id));
    const failed = new Set(changed("error").map(({ id }) => id));
    const boxes: Record<string, Box> = {};
    for (const { id, status } of transfers) {
      const box = before[id] ?? { open: true, byHand: false, status };
      let open = box.open;
      if (failed.has(id)) open = true;
      else if (
        completed.size > 0 &&
        status === "complete" &&
        !completed.has(id) &&
        !box.byHand &&
        id !== focusedId
      )
        open = false;
      if (open !== box.open) moved = true;
      boxes[id] = { open, byHand: box.byHand, status };
    }
    card.boxes = boxes;
  });
  return moved;
}
