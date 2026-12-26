import { afterAll, beforeEach, expect, test } from "bun:test";
import { createOpenOnce } from "./open-once";

const original = Object.getOwnPropertyDescriptor(globalThis, "document");
const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
let time = 0;

beforeEach(() => {
  time = 0;
  page.visibilityState = "visible";
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });
});

afterAll(() => {
  if (original) Object.defineProperty(globalThis, "document", original);
  else Reflect.deleteProperty(globalThis, "document");
});

function show(state: "hidden" | "visible") {
  page.visibilityState = state;
  page.dispatchEvent(new Event("visibilitychange"));
}

/** A system that answers only when the test says so. */
function system() {
  const answers: { done: () => void; fail: () => void }[] = [];
  const press = createOpenOnce(
    () =>
      new Promise<void>((resolve, reject) => {
        answers.push({ done: resolve, fail: () => reject("no app") });
      }),
    () => time,
  );
  return { answers, press };
}

test("a double tap opens one screen, before and after the system answers", async () => {
  const { answers, press } = system();
  const first = press();
  expect(await press()).toBe(false);
  answers[0].done();
  expect(await first).toBe(true);
  time = 400;
  expect(await press()).toBe(false);
  expect(answers).toHaveLength(1);
});

test("the button works again when the person comes back, however soon", async () => {
  const { answers, press } = system();
  const first = press();
  answers[0].done();
  await first;
  time = 200;
  show("hidden");
  show("visible");
  void press();
  expect(answers).toHaveLength(2);
});

test("a tap that arrives while the page is leaving opens nothing, however slow the phone", async () => {
  const { answers, press } = system();
  const first = press();
  show("hidden");
  answers[0].done();
  await first;
  time = 10_000;
  expect(await press()).toBe(false);
  show("visible");
  void press();
  expect(answers).toHaveLength(2);
});

test("an answer that comes after the return does not block the next press", async () => {
  const { answers, press } = system();
  const first = press();
  show("hidden");
  show("visible");
  answers[0].done();
  await first;
  void press();
  expect(answers).toHaveLength(2);
});

test("a screen that never covers the page blocks the button only for a few seconds", async () => {
  const { answers, press } = system();
  const first = press();
  answers[0].done();
  await first;
  time = 5000;
  void press();
  expect(answers).toHaveLength(2);
});

test("a failure is reported, and the next press tries again", async () => {
  const { answers, press } = system();
  const first = press();
  answers[0].fail();
  await expect(first).rejects.toBe("no app");
  const second = press();
  expect(answers).toHaveLength(2);
  // The failed press left nothing behind.
  answers[1].done();
  expect(await second).toBe(true);
  expect(await press()).toBe(false);
});
