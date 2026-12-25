import { expect, test } from "bun:test";
import { createPressGuard } from "./press-guard";

/** A page with a guard and a control behind the layers, which writes down every event it gets. */
function createPage() {
  // The guard hears the window first, and then the event goes down to the control.
  const window = new EventTarget();
  const heard: string[] = [];
  let clock = 0;
  const guard = createPressGuard(window, () => clock);
  const send = (type: string, at: number, init: object = {}) => {
    clock = at;
    const event = new Event(type, { cancelable: true });
    Object.defineProperties(event, {
      timeStamp: { value: at },
      ...Object.fromEntries(
        Object.entries({ detail: 1, pointerId: 1, pointerType: "touch", ...init }).map(
          ([key, value]) => [key, { value }],
        ),
      ),
    });
    if (type !== "wheel" && type !== "touchmove") window.addEventListener(type, hear);
    window.dispatchEvent(event);
    window.removeEventListener(type, hear);
    return event;
  };
  const hear = (event: Event) => heard.push(event.type);
  return {
    heard,
    send,
    close: (at: number) => {
      clock = at;
      guard.layerClosed();
    },
    press: (at: number) => ["pointerdown", "mousedown"].map((type) => send(type, at)),
    release: (at: number) => ["pointerup", "mouseup", "click"].map((type) => send(type, at)),
  };
}

const wholePress = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];

test("a press in the 300 ms after a layer closes reaches nothing", () => {
  for (const delay of [0, 20, 299]) {
    const page = createPage();
    page.close(1_000);
    const events = [...page.press(1_000 + delay), ...page.release(1_000 + delay + 40)];
    expect(page.heard).toEqual([]);
    // The browser itself does nothing either, such as moving the focus to a field.
    expect(events.map((event) => event.defaultPrevented)).toEqual(events.map(() => true));
  }
});

test("a press after 300 ms works the first time", () => {
  const page = createPage();
  page.close(1_000);
  page.press(1_300);
  page.release(1_340);
  expect(page.heard).toEqual(wholePress);
});

test("an early press reaches nothing, however late the release is", () => {
  const page = createPage();
  page.close(1_000);
  page.press(1_100);
  page.release(3_000);
  expect(page.heard).toEqual([]);

  page.press(3_050);
  page.release(3_090);
  expect(page.heard).toEqual(wholePress);
});

test("a press that is down when the program closes the layer does not click what was behind it", () => {
  const page = createPage();
  page.press(900);
  page.close(1_000);
  page.release(2_000);
  // The end of a drag still has to arrive.
  expect(page.heard).toEqual(["pointerdown", "mousedown", "pointerup"]);
});

test("a layer that closes on the release keeps the rest of that tap", () => {
  const page = createPage();
  page.send("pointerdown", 1_000);
  page.send("pointerup", 1_050);
  page.close(1_051);
  // The order with a finger.
  page.send("mousedown", 1_052);
  page.send("mouseup", 1_052);
  page.send("click", 1_052);
  expect(page.heard).toEqual(["pointerdown", "pointerup"]);
});

test("a second finger does not free an early press", () => {
  const page = createPage();
  page.close(1_000);
  page.send("pointerdown", 1_100, { pointerId: 1 });
  page.send("pointerdown", 1_400, { pointerId: 2 });
  page.send("pointerup", 1_450, { pointerId: 2 });
  page.send("pointerup", 1_500, { pointerId: 1 });
  page.send("click", 1_500);
  expect(page.heard).toEqual(["pointerdown", "pointerup"]);
});

test("the keyboard and a screen reader work right after a layer closes", () => {
  const page = createPage();
  page.press(950);
  page.release(990);
  page.heard.length = 0;
  page.close(1_000);
  page.send("keydown", 1_010);
  page.send("click", 1_010, { detail: 0 });
  page.send("keyup", 1_020);
  // Not even an early press holds them back.
  page.press(1_100);
  page.send("pointerup", 1_140);
  page.send("click", 1_150, { detail: 0 });
  expect(page.heard).toEqual(["keydown", "click", "keyup", "click"]);
});

test("a press right after the keyboard closes a layer works", () => {
  const page = createPage();
  page.send("keydown", 1_000);
  page.close(1_001);
  page.press(1_050);
  page.release(1_090);
  expect(page.heard).toEqual(["keydown", ...wholePress]);
});

test("a key from long ago does not let a press through when the program closes the layer", () => {
  const page = createPage();
  page.send("keydown", 1_000);
  page.close(9_000);
  page.press(9_050);
  page.release(9_090);
  expect(page.heard).toEqual(["keydown"]);
});

test("a tap after a key counts as the one that closed the layer", () => {
  const page = createPage();
  page.send("keydown", 1_000);
  page.press(1_100);
  page.release(1_140);
  page.close(1_150);
  page.heard.length = 0;
  page.press(1_250);
  page.release(1_290);
  expect(page.heard).toEqual([]);
});

test("a finger that turns into a scroll is let go, and nothing stops the scroll", () => {
  const page = createPage();
  page.close(1_000);
  page.send("pointerdown", 1_100);
  const moves = [page.send("touchmove", 1_120), page.send("wheel", 1_130)];
  page.send("pointercancel", 1_140);
  expect(moves.map((event) => event.defaultPrevented)).toEqual([false, false]);

  page.press(1_400);
  page.release(1_440);
  expect(page.heard).toEqual(wholePress);
});

test("a mouse press without a release does not hold back a later tap", () => {
  const page = createPage();
  page.send("pointerdown", 900, { pointerId: 9, pointerType: "mouse" });
  page.close(1_000);
  page.heard.length = 0;
  page.press(60_000);
  page.release(60_040);
  expect(page.heard).toEqual(wholePress);
});
