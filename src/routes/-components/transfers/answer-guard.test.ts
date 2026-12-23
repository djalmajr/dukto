import { expect, test } from "bun:test";
import { isMeantForRequest } from "./answer-guard";

test("a press in the first 500 ms of the next request is ignored", () => {
	expect(isMeantForRequest(10_000, 10_000)).toBe(false);
	expect(isMeantForRequest(10_030, 10_000)).toBe(false);
	expect(isMeantForRequest(10_499, 10_000)).toBe(false);
});

test("a press from before the next request came in is ignored", () => {
	expect(isMeantForRequest(9_990, 10_000)).toBe(false);
	expect(isMeantForRequest(1_000, 10_000)).toBe(false);
});

test("a press after 500 ms answers", () => {
	expect(isMeantForRequest(10_500, 10_000)).toBe(true);
	expect(isMeantForRequest(60_000, 10_000)).toBe(true);
});

test("the request that opens the dialog can be answered at once", () => {
	expect(isMeantForRequest(0, undefined)).toBe(true);
});
