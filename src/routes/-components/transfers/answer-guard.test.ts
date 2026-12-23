import { expect, test } from "bun:test";
import { createPress, isMeantForRequest } from "./answer-guard";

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

test("a click counts from when the pointer went down, however late the release is", () => {
	const press = createPress();
	press.down(pointer(1, 10_000));
	press.up(pointer(1, 15_000));
	expect(press.click(click(15_000))).toBe(10_000);

	press.down(pointer(1, 20_000));
	expect(press.click(click(20_050))).toBe(20_000);
});

test("a second finger does not replace the time of the first", () => {
	const press = createPress();
	press.down(pointer(1, 10_000));
	press.down(pointer(2, 11_000));
	press.up(pointer(2, 11_500));
	press.up(pointer(1, 12_000));
	expect(press.click(click(12_000))).toBe(10_000);
});

test("a finger that slid off the button does not hold back the next one", () => {
	const press = createPress();
	press.down(pointer(1, 10_000));
	press.up(pointer(1, 10_100));
	press.down(pointer(2, 20_000));
	press.up(pointer(2, 20_100));
	expect(press.click(click(20_100))).toBe(20_000);
});

test("a click without a press, as from a screen reader, counts from itself", () => {
	const press = createPress();
	expect(press.click(click(10_000))).toBe(10_000);

	press.down(pointer(1, 20_000));
	press.cancel(pointer(1, 20_100));
	expect(press.click(click(30_000))).toBe(30_000);
});

test("a click from the keyboard counts from itself", () => {
	const press = createPress();
	expect(press.click({ detail: 0, timeStamp: 10_000 })).toBe(10_000);
});
