import { afterAll, beforeEach, expect, mock, test } from "bun:test";

// Bun picks the server build of Solid, which has no effects. The app runs this one.
const solid = await import("solid-js/dist/solid.js");
mock.module("solid-js", () => solid);

let router: ReturnType<typeof fakeRouter>;
let close: (() => void) | undefined;

function fakeRouter() {
  const entries: Record<string, unknown>[] = [{}];
  let at = 0;
  let notify: ((type: string) => void) | undefined;
  const backs: number[] = [];
  return {
    backs,
    get entries() {
      return entries;
    },
    get at() {
      return at;
    },
    history: {
      get location() {
        return { href: "/", state: entries[at] };
      },
      canGoBack: () => at > 0,
      /** Back of the system: a browser reports it as GO when the step is not the next one. */
      go(steps: number) {
        at = Math.max(0, at + steps);
        notify?.("GO");
      },
      push(_href: string, state: Record<string, unknown>) {
        entries.splice(at + 1, entries.length);
        entries.push(state);
        at += 1;
      },
      replace(_href: string) {
        entries[at] = {};
      },
      back() {
        backs.push(at);
        // The step leaves after the call returns, as in a browser.
        queueMicrotask(() => {
          if (at > 0) at -= 1;
          notify?.("BACK");
        });
      },
      subscribe(
        listener: (event: { location: { state: unknown }; action: { type: string } }) => void,
      ) {
        notify = (type) => listener({ location: { state: entries[at] }, action: { type } });
        return () => {
          notify = undefined;
        };
      },
    },
  };
}

mock.module("@tanstack/solid-router", () => ({ useRouter: () => router }));

const { createHistoryStep } = await import("./history-step");

beforeEach(() => {
  router = fakeRouter();
  close?.();
  close = undefined;
});

afterAll(() => {
  mock.restore();
});

async function open(id: string, onExternalClose: () => void) {
  const step = solid.createRoot((dispose: () => void) => {
    close = dispose;
    return createHistoryStep(id, onExternalClose);
  });
  return step;
}

test("an answer takes away exactly one step and leaves an earlier one", async () => {
  // One earlier step, pushed by the test, stays in the history.
  router.history.push("/", { earlier: true });
  const step = await open("usageSharing", () => {});
  step.push();
  expect(router.at).toBe(2);
  // The answer and the closing effect both close: only one back may run.
  step.remove();
  step.remove();
  expect(router.backs).toHaveLength(1);
  await Promise.resolve();
  await Promise.resolve();
  expect(router.at).toBe(1);
  expect(router.entries[router.at]).toEqual({ earlier: true });
});

test("Back takes the step away and a later remove does nothing more", async () => {
  let external = 0;
  const step = await open("usageSharing", () => {
    external += 1;
  });
  step.push();
  router.history.back();
  await Promise.resolve();
  await Promise.resolve();
  expect(external).toBe(1);
  expect(router.at).toBe(0);
  step.remove();
  expect(router.backs).toHaveLength(1);
});

test("a jump over the step closes it too", async () => {
  let external = 0;
  router.history.push("/", { earlier: true });
  const step = await open("usageSharing", () => {
    external += 1;
  });
  step.push();
  router.history.go(-2);
  expect(external).toBe(1);
  step.remove();
  expect(router.backs).toHaveLength(0);
});
