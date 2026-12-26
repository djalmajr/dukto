import { expect, test } from "bun:test";
import { createSteadyTap } from "./steady-tap";

function createPage() {
  const page = new EventTarget();
  let clock = 0;
  const tap = createSteadyTap(page, () => clock);
  const event = (type: string, button: object | null, at: number, init: object = {}) => {
    clock = at;
    const created = new Event(type);
    const { onCard = true, ...values } = { onCard: true, ...init };
    const properties = {
      button: 0,
      buttons: 0,
      detail: 1,
      pointerId: 1,
      pointerType: "mouse",
      target: {
        closest: (selector: string) => (selector === "button" ? button : onCard ? {} : null),
      },
      timeStamp: at,
      ...values,
    };
    for (const [key, value] of Object.entries(properties))
      Object.defineProperty(created, key, { value });
    return created as MouseEvent;
  };
  return {
    tap,
    changed: (at: number) => {
      clock = at;
      tap.changed();
    },
    send: (type: string, at: number, init?: object) =>
      page.dispatchEvent(event(type, null, at, init)),
    down: (button: object | null, at: number, init?: object) =>
      page.dispatchEvent(event("pointerdown", button, at, init)),
    up: (at: number, init?: object) => page.dispatchEvent(event("pointerup", null, at, init)),
    misses: (button: object | null, at: number, detail = 1) =>
      tap.misses(event("click", button, at, { detail })),
  };
}

const cancel = {};
const openFolder = {};

test("a tap works when nothing changed", () => {
  const page = createPage();
  page.down(cancel, 5_000);
  expect(page.misses(cancel, 5_040)).toBe(false);
});

test("a transfer that ends under the finger does not turn the tap into another action", () => {
  const page = createPage();
  page.down(cancel, 5_000);
  page.changed(5_020);
  expect(page.misses(openFolder, 5_040)).toBe(true);
  // The same button is still there, so the person gets what they pressed.
  expect(page.misses(cancel, 5_040)).toBe(false);
});

test("a tap that was on its way when a transfer ends does nothing, and a later one works", () => {
  const page = createPage();
  page.changed(5_000);
  page.down(openFolder, 5_299);
  expect(page.misses(openFolder, 6_000)).toBe(true);
  page.down(openFolder, 5_300);
  expect(page.misses(openFolder, 5_340)).toBe(false);
});

test("the keyboard and a screen reader always work", () => {
  const page = createPage();
  page.changed(5_000);
  expect(page.misses(openFolder, 5_001, 0)).toBe(false);
});

test("nothing moves by itself from the press until its click", async () => {
  const page = createPage();
  expect(page.tap.pressing()).toBe(false);
  page.down(cancel, 5_000);
  expect(page.tap.pressing()).toBe(true);
  page.up(5_040);
  expect(page.tap.pressing()).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 350));
  expect(page.tap.pressing()).toBe(false);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 350));

test("a mouse whose release never comes is let go when it moves without a button", () => {
  const page = createPage();
  page.down(cancel, 5_000);
  page.send("pointermove", 5_010, { buttons: 1 });
  expect(page.tap.pressing()).toBe(true);
  page.send("pointermove", 9_000);
  expect(page.tap.pressing()).toBe(false);
});

test("a press outside the cards or with another button of the mouse holds nothing", () => {
  const page = createPage();
  page.down(null, 5_000, { onCard: false });
  expect(page.tap.pressing()).toBe(false);
  page.down(cancel, 6_000, { button: 2 });
  expect(page.tap.pressing()).toBe(false);
  // One mouse has one press, so the one before it ended.
  page.down(cancel, 7_000);
  page.down(null, 8_000, { onCard: false });
  expect(page.tap.pressing()).toBe(false);
});

test("a finger holds the boxes until it leaves, however it moves", async () => {
  const page = createPage();
  const finger = (pointerId: number) => ({
    isPrimary: pointerId === 1,
    pointerType: "touch",
    pointerId,
  });
  page.down(cancel, 5_000, finger(1));
  page.send("pointermove", 5_100, finger(1));
  page.down(null, 5_200, { ...finger(2), onCard: false });
  page.up(5_300, finger(2));
  await settle();
  expect(page.tap.pressing()).toBe(true);
  // The page scrolls with the finger.
  page.send("pointercancel", 5_400, finger(1));
  expect(page.tap.pressing()).toBe(true);
  await settle();
  expect(page.tap.pressing()).toBe(false);
});

test("a finger whose release never comes is let go by the next tap", async () => {
  const page = createPage();
  const finger = (pointerId: number) => ({ isPrimary: true, pointerType: "touch", pointerId });
  page.down(cancel, 5_000, finger(1));
  page.down(cancel, 6_000, finger(2));
  expect(page.tap.pressing()).toBe(true);
  page.up(6_040, finger(2));
  await settle();
  expect(page.tap.pressing()).toBe(false);

  page.down(cancel, 7_000, finger(3));
  page.down(null, 8_000, { ...finger(4), onCard: false });
  expect(page.tap.pressing()).toBe(false);
});

test("the mouse that moves right after its release does not cut the wait for the click", async () => {
  const page = createPage();
  page.down(cancel, 5_000);
  page.up(5_040);
  page.send("pointermove", 5_041);
  expect(page.tap.pressing()).toBe(true);
  await settle();
  expect(page.tap.pressing()).toBe(false);
});
