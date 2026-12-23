import { expect, test } from "bun:test";
import { expectsBytes } from "./transfer-stall";

const item = (bytes_sent: number, completed = false) => ({
	bytes_sent,
	bytes_total: 10,
	completed,
});

test("an active transfer expects bytes until the last one", () => {
	expect(expectsBytes({ status: "active", bytesSent: 0, bytesTotal: 20 })).toBe(true);
	expect(expectsBytes({ status: "active", bytesSent: 19, bytesTotal: 20 })).toBe(true);
	expect(expectsBytes({ status: "active", bytesSent: 20, bytesTotal: 20 })).toBe(false);
});

test("an item that is being written to the disk is not a missing answer", () => {
	const active = { status: "active", bytesSent: 10, bytesTotal: 20 } as const;
	expect(expectsBytes({ ...active, items: [item(10), item(0)] })).toBe(false);
	expect(expectsBytes({ ...active, items: [item(10, true), item(0)] })).toBe(true);
	expect(expectsBytes({ ...active, bytesSent: 5, items: [item(5), item(0)] })).toBe(true);
});

test("a transfer that waits, ended, or failed expects no bytes", () => {
	for (const status of ["waiting_approval", "complete", "error"] as const)
		expect(expectsBytes({ status, bytesSent: 5, bytesTotal: 20 })).toBe(false);
});
