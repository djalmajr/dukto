import type { TransferItemSlot, TransferSlot } from "./peer-card";

/** How long a transfer goes on without new bytes before the card says so. */
export const STALLED_AFTER_MS = 5_000;

/**
 * Tells whether the bytes should be coming now. After the last byte of an item, the receiving device
 * is writing it to the disk, which can take a while and is not the fault of the other device.
 */
export function expectsBytes(
	transfer: Pick<TransferSlot, "status" | "bytesSent" | "bytesTotal"> & {
		items?: Pick<TransferItemSlot, "bytes_sent" | "bytes_total" | "completed">[];
	},
) {
	if (transfer.status !== "active" || transfer.bytesSent >= transfer.bytesTotal) return false;
	return !transfer.items?.some(
		(item) => !item.completed && item.bytes_total > 0 && item.bytes_sent >= item.bytes_total,
	);
}
