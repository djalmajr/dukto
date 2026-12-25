import { expect, test } from "bun:test";
import { createHold } from "./hold-to-drag";

const HOLD = 20;
const after = (ms: number) => new Promise((done) => setTimeout(done, ms));
const at = (clientX: number, clientY: number, pointerId = 1) => ({ clientX, clientY, pointerId });

function start() {
  const held: number[] = [];
  return { held, hold: createHold((finger) => held.push(finger.pointerId), HOLD) };
}

test("a finger that rests on the card starts the drag, once", async () => {
  const { held, hold } = start();
  hold.down(at(100, 100));
  expect(held).toStrictEqual([]);
  await after(HOLD * 3);
  expect(held).toStrictEqual([1]);
});

test("a finger that trembles still starts the drag", async () => {
  const { held, hold } = start();
  hold.down(at(100, 100));
  hold.move(at(106, 106));
  await after(HOLD * 3);
  expect(held).toStrictEqual([1]);
});

test("a finger that slides scrolls the list and starts no drag", async () => {
  const { held, hold } = start();
  hold.down(at(100, 100));
  hold.move(at(100, 88));
  hold.move(at(100, 100));
  await after(HOLD * 3);
  expect(held).toStrictEqual([]);
});

test("a tap starts no drag", async () => {
  const { held, hold } = start();
  hold.down(at(100, 100));
  hold.up({ pointerId: 1 });
  await after(HOLD * 3);
  expect(held).toStrictEqual([]);
});

test("a canceled touch starts no drag", async () => {
  const { held, hold } = start();
  hold.down(at(100, 100));
  hold.cancel();
  await after(HOLD * 3);
  expect(held).toStrictEqual([]);
});

test("another finger does not end the wait", async () => {
  const { held, hold } = start();
  hold.down(at(100, 100));
  hold.move(at(300, 300, 2));
  hold.up({ pointerId: 2 });
  await after(HOLD * 3);
  expect(held).toStrictEqual([1]);
});

test("a second touch waits its whole time", async () => {
  const held: number[] = [];
  const hold = createHold((finger) => held.push(finger.pointerId), 200);
  hold.down(at(100, 100));
  await after(120);
  hold.up({ pointerId: 1 });
  hold.down(at(100, 100, 2));
  await after(120);
  expect(held).toStrictEqual([]);
  await after(200);
  expect(held).toStrictEqual([2]);
});

test("a second finger takes the place of the first, which never starts the drag", async () => {
  const { held, hold } = start();
  hold.down(at(100, 100));
  hold.down(at(300, 300, 2));
  await after(HOLD * 3);
  expect(held).toStrictEqual([2]);
});

test("a second finger does not inherit the time of the first", async () => {
  const held: number[] = [];
  const hold = createHold((finger) => held.push(finger.pointerId), 200);
  hold.down(at(100, 100));
  await after(120);
  hold.down(at(300, 300, 2));
  await after(120);
  expect(held).toStrictEqual([]);
});

test("a finger that slides sideways starts no drag", async () => {
  const { held, hold } = start();
  hold.down(at(100, 100));
  hold.move(at(112, 100));
  await after(HOLD * 3);
  expect(held).toStrictEqual([]);
});

test("the usual wait is long enough for a slide and short enough for a person", async () => {
  const held: number[] = [];
  const hold = createHold((finger) => held.push(finger.pointerId));
  hold.down(at(100, 100));
  await after(250);
  expect(held).toStrictEqual([]);
  await after(500);
  expect(held).toStrictEqual([1]);
});
