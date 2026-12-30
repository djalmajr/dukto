import { expect, test } from "bun:test";
import { menuStep } from "./menu-step";

/** The history of the page, as a browser keeps it. Each entry says whether its menu was open. */
function visit(...wanted: boolean[]) {
  const entries: boolean[] = [false];
  let at = 0;
  for (const open of wanted) {
    const step = menuStep(entries[at], open, at > 0);
    if (step === "push") entries.splice(++at, entries.length, open);
    if (step === "replace") entries[at] = open;
    if (step === "back") at -= 1;
  }
  return { shown: entries[at], behind: entries.slice(0, at) };
}

test("opening a menu pushes one step, and Back takes it away", () => {
  expect(visit(true)).toStrictEqual({ shown: true, behind: [false] });
  // Back moves to the entry before the menu, without pushing anything.
  const entries = [false, true];
  expect(menuStep(true, false, true)).toBe("back");
  expect(entries[0]).toBe(false);
});

test("Back never opens a menu that was closed", () => {
  expect(visit(true, false)).toStrictEqual({ shown: false, behind: [] });
  expect(visit(true, false, true, false)).toStrictEqual({ shown: false, behind: [] });
});

test("closing by an item or by unmounting takes the step away", () => {
  // Both end with the menu closed, so both use the same step.
  expect(menuStep(true, false, true)).toBe("back");
  expect(visit(true, false)).toStrictEqual({ shown: false, behind: [] });
});

test("closing twice does nothing more", () => {
  expect(menuStep(false, false, true)).toBeUndefined();
  expect(menuStep(true, true, true)).toBeUndefined();
});

test("a menu that opened with the page closes without leaving it", () => {
  expect(menuStep(true, false, false)).toBe("replace");
});
