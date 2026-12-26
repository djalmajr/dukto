import { expect, test } from "bun:test";
import { createSteadyTap } from "./steady-tap";

function createPage() {
  const page = new EventTarget();
  let clock = 0;
  const tap = createSteadyTap(page, () => clock);
  const event = (type: string, button: object | null, at: number, detail = 1) => {
    clock = at;
    const created = new Event(type);
    Object.defineProperties(created, {
      detail: { value: detail },
      target: { value: { closest: () => button } },
      timeStamp: { value: at },
    });
    return created as MouseEvent;
  };
  return {
    tap,
    changed: (at: number) => {
      clock = at;
      tap.changed();
    },
    down: (button: object | null, at: number) =>
      page.dispatchEvent(event("pointerdown", button, at)),
    up: (at: number) => page.dispatchEvent(event("pointerup", null, at)),
    misses: (button: object | null, at: number, detail?: number) =>
      tap.misses(event("click", button, at, detail)),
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
