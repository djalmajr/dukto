import { expect, test } from "bun:test";
import { dialogStep } from "./dialog-step";

/** The history of the page, as a browser keeps it. */
function visit(...wanted: Array<"internet" | "settings" | undefined>) {
  const entries: Array<"internet" | "settings" | undefined> = [undefined];
  let at = 0;
  for (const dialog of wanted) {
    const step = dialogStep(entries[at], dialog, at > 0);
    if (step === "push") entries.splice(++at, entries.length, dialog);
    if (step === "replace") entries[at] = dialog;
    if (step === "back") at -= 1;
  }
  return { shown: entries[at], behind: entries.slice(0, at) };
}

test("Back closes the open dialog", () => {
  expect(visit("settings")).toStrictEqual({ shown: "settings", behind: [undefined] });
  expect(visit("internet")).toStrictEqual({ shown: "internet", behind: [undefined] });
});

test("Back never opens a dialog that was closed", () => {
  expect(visit("settings", undefined)).toStrictEqual({ shown: undefined, behind: [] });
  expect(visit("settings", undefined, "internet", undefined)).toStrictEqual({
    shown: undefined,
    behind: [],
  });
});

test("an invitation link that arrives over Settings takes its place", () => {
  expect(visit("settings", "internet")).toStrictEqual({ shown: "internet", behind: [undefined] });
  expect(visit("settings", "internet", undefined)).toStrictEqual({ shown: undefined, behind: [] });
});

test("closing twice does nothing more", () => {
  expect(dialogStep(undefined, undefined, true)).toBeUndefined();
  expect(dialogStep("settings", "settings", true)).toBeUndefined();
});

test("a dialog that opened with the page closes without leaving it", () => {
  expect(dialogStep("internet", undefined, false)).toBe("replace");
});
