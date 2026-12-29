import { expect, jest, test } from "bun:test";
import { stopTapThrough } from "./tap-through";

function page() {
  const target = new EventTarget();
  let clicks = 0;
  target.addEventListener("click", () => {
    clicks += 1;
  });
  const send = (type: string) => target.dispatchEvent(new Event(type, { cancelable: true }));
  return { target, send, clicks: () => clicks };
}

test("the click of the tap that closed the menu does not reach what was behind it", () => {
  const { target, send, clicks } = page();
  stopTapThrough(target, () => false);

  expect(send("click")).toBe(false);
  expect(clicks()).toBe(0);

  send("click");
  expect(clicks()).toBe(1);
});

test("a click that lands on the menu itself works", () => {
  const { target, send, clicks } = page();
  stopTapThrough(target, () => true);

  expect(send("click")).toBe(true);
  expect(clicks()).toBe(1);
});

test.each(["pointerdown", "keydown"])("a new gesture works at once (%s)", (gesture) => {
  const { target, send, clicks } = page();
  stopTapThrough(target, () => false);

  send(gesture);
  send("click");
  expect(clicks()).toBe(1);
});

test("a click without a gesture works later, as the one of a screen reader", () => {
  jest.useFakeTimers();
  try {
    const { target, send, clicks } = page();
    stopTapThrough(target, () => false);

    jest.advanceTimersByTime(1000);
    send("click");
    expect(clicks()).toBe(1);
  } finally {
    jest.useRealTimers();
  }
});
