import { expect, test } from "bun:test";
import { createAnswerGuard, isMeantForRequest } from "./answer-guard";

const pointer = (pointerId: number, timeStamp: number) => ({ pointerId, timeStamp });
const click = (timeStamp: number) => ({ detail: 1, timeStamp });

test("a press in the first 500 ms of a request is ignored", () => {
  expect(isMeantForRequest(10_000, 10_000)).toBe(false);
  expect(isMeantForRequest(10_030, 10_000)).toBe(false);
  expect(isMeantForRequest(10_499, 10_000)).toBe(false);
});

test("a press from before the request came in is ignored", () => {
  expect(isMeantForRequest(9_990, 10_000)).toBe(false);
  expect(isMeantForRequest(1_000, 10_000)).toBe(false);
});

test("a press after 500 ms answers", () => {
  expect(isMeantForRequest(10_500, 10_000)).toBe(true);
  expect(isMeantForRequest(60_000, 10_000)).toBe(true);
});

/** A guard with a request on the screen since `shownAt`. */
function guardAt(shownAt: number) {
  const guard = createAnswerGuard();
  guard.show(shownAt);
  return guard;
}

test("a click counts from when the pointer went down, however late the release is", () => {
  const guard = guardAt(10_000);
  guard.pointerDown(pointer(1, 10_400));
  guard.pointerEnd(pointer(1, 15_000));
  expect(guard.allows(click(15_000))).toBe(false);

  guard.pointerDown(pointer(1, 15_100));
  guard.pointerEnd(pointer(1, 15_150));
  expect(guard.allows(click(15_150))).toBe(true);
});

test("a press that starts on one request does not answer the next", () => {
  const guard = guardAt(10_000);
  guard.pointerDown(pointer(1, 11_000));
  guard.show(12_000);
  guard.pointerEnd(pointer(1, 13_000));
  expect(guard.allows(click(13_000))).toBe(false);
});

test("a second finger does not hide a press that started too early", () => {
  const guard = guardAt(10_000);
  guard.pointerDown(pointer(1, 10_100));
  guard.pointerDown(pointer(2, 11_000));
  guard.pointerEnd(pointer(2, 11_100));
  guard.pointerEnd(pointer(1, 12_000));
  expect(guard.allows(click(12_000))).toBe(false);
});

test("a press that ended with an earlier request does not hold back the next one", () => {
  const guard = guardAt(10_000);
  guard.pointerDown(pointer(1, 11_000));
  guard.show(11_100);
  guard.pointerEnd(pointer(1, 11_200));
  guard.show(20_000);
  guard.pointerDown(pointer(2, 21_000));
  guard.pointerEnd(pointer(2, 21_100));
  expect(guard.allows(click(21_100))).toBe(true);
});

test("a click without a pointer, as from a screen reader, counts from itself", () => {
  const guard = guardAt(10_000);
  expect(guard.allows(click(10_400))).toBe(false);
  expect(guard.allows(click(10_600))).toBe(true);

  guard.pointerDown(pointer(1, 10_700));
  guard.pointerEnd(pointer(1, 10_800));
  expect(guard.allows(click(20_000))).toBe(true);
});

test("an early press does not hold back a later click without a pointer", () => {
  const guard = guardAt(10_000);
  guard.pointerDown(pointer(1, 10_100));
  guard.pointerEnd(pointer(1, 10_600));
  expect(guard.allows(click(11_099))).toBe(false);
  expect(guard.allows(click(11_100))).toBe(true);
});

test("a key counts from itself, also right after an early press", () => {
  const guard = guardAt(10_000);
  guard.pointerDown(pointer(1, 10_100));
  guard.pointerEnd(pointer(1, 10_600));
  expect(guard.allows({ detail: 0, timeStamp: 10_700 })).toBe(true);
  expect(guard.allows({ detail: 0, timeStamp: 10_300 })).toBe(false);
});
