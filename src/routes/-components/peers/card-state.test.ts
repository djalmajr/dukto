import { expect, test } from "bun:test";
import {
  followTransfers,
  isBoxOpen,
  isCardCollapsed,
  openCard,
  toggleBox,
  toggleCard,
} from "./card-state";
import type { TransferSlot } from "./peer-card";

const states = (entries: Record<string, TransferSlot["status"]>) =>
  Object.entries(entries).map(([id, status]) => ({ id, status }));

/** A device of its own for each test, because the state is shared by the whole page. */
function device(id: string) {
  return {
    follow: (entries: Record<string, TransferSlot["status"]>, focused?: string) =>
      followTransfers(id, states(entries), focused),
    open: (...ids: string[]) => ids.filter((transfer) => isBoxOpen(id, transfer)),
    toggle: (transfer: string, status: TransferSlot["status"]) =>
      toggleBox(id, { id: transfer, status }),
  };
}

test("the last transfer that completes stays open and the ones before it collapse", () => {
  const card = device("completes");
  expect(card.open("a", "b")).toEqual(["a", "b"]);
  expect(card.follow({ a: "active", b: "active", c: "waiting_approval" })).toBe(false);
  expect(card.follow({ a: "complete", b: "active", c: "active" })).toBe(false);
  expect(card.open("a", "b", "c")).toEqual(["a", "b", "c"]);

  expect(card.follow({ a: "complete", b: "complete", c: "active" })).toBe(true);
  expect(card.open("a", "b", "c")).toEqual(["b", "c"]);

  // Nothing ended, so nothing moves.
  expect(card.follow({ a: "complete", b: "complete", c: "active", d: "active" })).toBe(false);
  expect(card.open("a", "b", "c", "d")).toEqual(["b", "c", "d"]);
});

test("a transfer that completes leaves alone what the person changed and what has the focus", () => {
  const card = device("by-hand");
  card.follow({ a: "active", b: "active", c: "active", d: "active", e: "active" });
  card.follow({ a: "complete", b: "active", c: "active", d: "active", e: "active" });
  card.follow({ a: "complete", b: "complete", c: "active", d: "active", e: "active" });
  card.toggle("a", "complete"); // It collapsed by itself, and the person opens it.
  card.follow({ a: "complete", b: "complete", c: "complete", d: "active", e: "active" }, "b");
  expect(card.open("a", "b", "c", "d", "e")).toEqual(["a", "b", "c", "d", "e"]);

  // Without the focus, the next one collapses it.
  card.toggle("e", "active");
  card.follow({ a: "complete", b: "complete", c: "complete", d: "complete", e: "active" });
  expect(card.open("a", "b", "c", "d", "e")).toEqual(["a", "d"]);
  // The one that completes does not open against the person either.
  card.follow({ a: "complete", b: "complete", c: "complete", d: "complete", e: "complete" });
  expect(card.open("a", "b", "c", "d", "e")).toEqual(["a"]);
});

test("a failed transfer opens once and only the person collapses it", () => {
  const card = device("fails");
  card.follow({ a: "active", b: "active" });
  card.toggle("a", "active");
  expect(card.open("a")).toEqual([]);
  expect(card.follow({ a: "error", b: "active" })).toBe(true);
  expect(card.open("a")).toEqual(["a"]);
  card.follow({ a: "error", b: "complete" });
  expect(card.open("a", "b")).toEqual(["a", "b"]);

  card.toggle("a", "error");
  card.follow({ a: "error", b: "complete", c: "active" });
  expect(card.open("a")).toEqual([]);
});

test("a collapsed card stays so when transfers come, end, and fail", () => {
  const card = device("collapsed");
  card.follow({ a: "active" });
  expect(isCardCollapsed("collapsed")).toBe(false);
  toggleCard("collapsed");
  card.follow({ a: "active", b: "active" });
  card.follow({ a: "error", b: "complete" });
  card.follow({ b: "complete" });
  expect(isCardCollapsed("collapsed")).toBe(true);
  // Only for this device.
  expect(isCardCollapsed("fails")).toBe(false);

  openCard("collapsed");
  expect(isCardCollapsed("collapsed")).toBe(false);
  openCard("collapsed");
  expect(isCardCollapsed("collapsed")).toBe(false);
});

test("a card without transfers starts again", () => {
  const card = device("empty");
  card.follow({ a: "active" });
  card.toggle("a", "active");
  toggleCard("empty");
  card.follow({});
  expect(isCardCollapsed("empty")).toBe(false);
  card.follow({ a: "active" });
  expect(card.open("a")).toEqual(["a"]);

  // The card can leave the page with its transfers, and come back with others.
  toggleCard("empty");
  card.follow({ b: "active" });
  expect(isCardCollapsed("empty")).toBe(false);
});

test("a person can change a box and a card before their first state is known", () => {
  const card = device("early");
  toggleCard("early");
  card.follow({ a: "active" });
  expect(isCardCollapsed("early")).toBe(true);
  card.toggle("b", "active");
  card.follow({ a: "active", b: "active" });
  expect(card.open("a", "b")).toEqual(["a"]);
});
