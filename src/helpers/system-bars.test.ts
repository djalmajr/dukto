import { afterEach, expect, spyOn, test } from "bun:test";
import { type SystemBarsTheme, createSystemBars } from "./system-bars";

const errors = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => errors.mockClear());

test("sends one theme at a time, and the last one goes last", async () => {
  const sent: SystemBarsTheme[] = [];
  const answers: Array<() => void> = [];
  const match = createSystemBars((theme) => {
    sent.push(theme);
    return new Promise((resolve) => answers.push(resolve));
  });

  const first = match("light");
  void match("dark");
  void match("light");
  void match("dark");
  // Nothing goes before the answer to the first call.
  expect(sent).toEqual(["light"]);
  answers[0]?.();
  await Bun.sleep(0);
  expect(sent).toEqual(["light", "dark"]);
  answers[1]?.();
  await first;
  expect(sent).toEqual(["light", "dark"]);
});

test("does not repeat a theme that the bars already have", async () => {
  const sent: SystemBarsTheme[] = [];
  const match = createSystemBars(async (theme) => void sent.push(theme));
  await match("dark");
  await match("dark");
  await match("light");
  expect(sent).toEqual(["dark", "light"]);
});

test("a failed call is reported, and the next theme still goes", async () => {
  const sent: SystemBarsTheme[] = [];
  const match = createSystemBars(async (theme) => {
    sent.push(theme);
    if (sent.length === 1) throw "no answer from Android";
  });
  await match("dark");
  expect(errors).toHaveBeenCalledTimes(1);
  await match("light");
  expect(sent).toEqual(["dark", "light"]);
  expect(errors).toHaveBeenCalledTimes(1);
});
