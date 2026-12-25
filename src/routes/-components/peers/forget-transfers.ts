import { releaseSelectedFiles } from "~/helpers/tauri";
import { clearTransfer, transfers } from "~/routes/-stores/transfers";
import { peers } from "~/stores/peers";

/**
 * Removes the transfers of a device that was disconnected on purpose, because a card stays on the
 * list while it has any. A device that is also on the local network keeps its card and them.
 */
export function forgetTransfers(peerId: string) {
  if (peers[peerId]) return;
  const own = Object.values(transfers).filter((transfer) => transfer.peer_device_id === peerId);
  // The native side releases the files of a completed send. The others were kept for a new try.
  const paths = own
    .filter((transfer) => transfer.direction === "send" && transfer.status !== "complete")
    .flatMap((transfer) => transfer.files?.map((file) => file.path) ?? []);
  for (const transfer of own) clearTransfer(transfer.transfer_id);
  void releaseSelectedFiles(paths).catch(() => undefined);
}
