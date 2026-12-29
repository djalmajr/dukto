import { listen } from "@tauri-apps/api/event";
import { createStore, produce } from "solid-js/store";
import {
  type FileMetadataInfo,
  cancelTransfer as cancelNativeTransfer,
  releaseSelectedFiles,
  respondTransfer,
} from "~/helpers/tauri";
import type { TransferSlot } from "~/routes/-components/peers/peer-card";
import type { PeerIdentity } from "~/stores/peers";
import { formatBytes } from "~/utils/format";

export interface TransferProgress {
  transfer_id: string;
  bytes_sent: number;
  bytes_total: number;
  speed_bps: number;
  percent: number;
  item_name?: string;
  items?: TransferItemDescriptor[];
  item_progress?: TransferItemProgress;
}

export interface TransferItemDescriptor {
  item_id: string;
  name: string;
  kind: "File" | "Directory";
  size_bytes: number;
  item_count: number;
}

export interface TransferItemProgress {
  item_id: string;
  bytes_sent: number;
  bytes_total: number;
  completed: boolean;
}

export interface TransferItemState extends TransferItemDescriptor {
  bytes_sent: number;
  bytes_total: number;
  completed: boolean;
}

export interface IncomingRequest {
  transfer_id: string;
  sender_device_id: string;
  sender?: PeerIdentity | null;
  item_count: number;
  total_size: number;
}

export type TransferStatus =
  | "waiting_approval"
  | "sending"
  | "receiving"
  | "complete"
  | "error"
  | "rejected";

export interface ActiveTransfer {
  transfer_id: string;
  peer_device_id: string;
  peer?: PeerIdentity;
  direction: "send" | "receive";
  status: TransferStatus;
  percent: number;
  bytes_sent: number;
  bytes_total: number;
  speed_bps?: number;
  /** Nothing comes from the other device, not even the packets that keep the connection alive. */
  silent?: boolean;
  error?: string;
  completed_at?: number;
  current_item_name?: string;
  item_names?: string[];
  items?: TransferItemState[];
  /** How many files and empty folders the request announced, which the items add up to. */
  item_count?: number;
  /** Selected files of an outgoing transfer, kept until it completes or is dismissed. */
  files?: FileMetadataInfo[];
}

const [transfers, setTransfers] = createStore<Record<string, ActiveTransfer>>({});
const [incomingRequest, setIncomingRequest] = createStore<{
  current: IncomingRequest | null;
  queue: IncomingRequest[];
}>({ current: null, queue: [] });
const respondingTo = new Set<string>();
const retrying = new Set<string>();
const retiredTransferIds = new Set<string>();
/** Accepted before their request arrived, so they must not open the dialog. */
const acceptedEarly = new Set<string>();
/** Answered here too late. If they were accepted elsewhere, their transfer still has to appear. */
const answeredLate = new Map<string, IncomingRequest>();
const MAX_RETIRED_TRANSFER_IDS = 1024;

function retireTransferId(transferId: string) {
  retiredTransferIds.add(transferId);
  if (retiredTransferIds.size > MAX_RETIRED_TRANSFER_IDS) {
    const oldest = retiredTransferIds.values().next().value;
    if (oldest) retiredTransferIds.delete(oldest);
  }
}

function formatTransferSpeed(speedBps?: number) {
  if (!speedBps || speedBps <= 0) return undefined;
  return `${formatBytes(speedBps)}/s`;
}

function canRetry(transfer?: ActiveTransfer) {
  return (
    transfer?.direction === "send" &&
    (transfer.status === "error" || transfer.status === "rejected") &&
    Boolean(transfer.files?.length)
  );
}

/**
 * Whether more items may still come. A sender knows all of them from the start. A receiver gets them
 * one by one when the header has no list: from an older version, or with hundreds of items.
 */
function hasPartialItems({ direction, items, item_count }: ActiveTransfer) {
  if (direction === "send" || !items?.length) return false;
  return items.reduce((sum, item) => sum + item.item_count, 0) !== item_count;
}

function toTransferSlot(transfer: ActiveTransfer): TransferSlot {
  return {
    id: transfer.transfer_id,
    direction: transfer.direction,
    status:
      transfer.status === "complete"
        ? "complete"
        : transfer.status === "error" || transfer.status === "rejected"
          ? "error"
          : transfer.status === "waiting_approval"
            ? "waiting_approval"
            : "active",
    percent: transfer.percent,
    bytesSent: transfer.bytes_sent,
    bytesTotal: transfer.bytes_total,
    speed: formatTransferSpeed(transfer.speed_bps),
    silent: transfer.silent,
    errorMsg: transfer.error,
    currentItemName: transfer.current_item_name,
    itemNames: transfer.item_names,
    items: transfer.items,
    itemsPartial: hasPartialItems(transfer),
    retryable: canRetry(transfer),
  };
}

function getPeerTransfers(peerId: string): TransferSlot[] | undefined {
  const peerTransfers = Object.values(transfers).filter(
    (transfer) => transfer.peer_device_id === peerId,
  );
  if (peerTransfers.length === 0) return undefined;
  return peerTransfers.map(toTransferSlot);
}

function removeIncomingRequest(transferId: string) {
  const current = incomingRequest.current;
  const queue = incomingRequest.queue;
  if (current?.transfer_id === transferId) {
    setIncomingRequest({ current: queue[0] ?? null, queue: queue.slice(1) });
    return;
  }
  if (queue.some((request) => request.transfer_id === transferId)) {
    setIncomingRequest(
      "queue",
      queue.filter((request) => request.transfer_id !== transferId),
    );
  }
}

/** The request ended or its transfer is on screen, so nothing about it is waiting any more. */
function settleIncomingRequest(transferId: string) {
  answeredLate.delete(transferId);
  removeIncomingRequest(transferId);
}

function hasIncomingRequest(transferId: string) {
  return (
    incomingRequest.current?.transfer_id === transferId ||
    incomingRequest.queue.some((request) => request.transfer_id === transferId)
  );
}

function findIncomingRequest(transferId: string) {
  if (incomingRequest.current?.transfer_id === transferId) return incomingRequest.current;
  return incomingRequest.queue.find((request) => request.transfer_id === transferId);
}

function isTerminal(status?: TransferStatus) {
  return status === "complete" || status === "error" || status === "rejected";
}

function toItemState(
  descriptor: TransferItemDescriptor,
  previous?: TransferItemState,
): TransferItemState {
  return {
    ...descriptor,
    bytes_sent: previous?.bytes_sent ?? 0,
    bytes_total: previous?.bytes_total ?? descriptor.size_bytes,
    completed: previous?.completed ?? false,
  };
}

function mergeItemDescriptors(
  previous: TransferItemState[] | undefined,
  descriptors: TransferItemDescriptor[] | undefined,
): TransferItemState[] | undefined {
  if (!descriptors?.length) return previous;
  const previousById = new Map((previous ?? []).map((item) => [item.item_id, item]));
  const merged = [...(previous ?? [])];
  for (const descriptor of descriptors) {
    const existing = previousById.get(descriptor.item_id);
    const next = toItemState(descriptor, existing);
    const index = merged.findIndex((item) => item.item_id === descriptor.item_id);
    if (index === -1) merged.push(next);
    else merged[index] = next;
  }
  return merged;
}

function mergeItemProgress(
  items: TransferItemState[] | undefined,
  progress: TransferItemProgress | undefined,
): TransferItemState[] | undefined {
  if (!progress) return items;
  const index = items?.findIndex((item) => item.item_id === progress.item_id) ?? -1;
  if (index === -1) return items;
  const next = [...(items ?? [])];
  next[index] = {
    ...next[index],
    bytes_sent: progress.bytes_sent,
    bytes_total: progress.bytes_total,
    completed: progress.completed,
  };
  return next;
}

function completeItems(items: TransferItemState[] | undefined): TransferItemState[] | undefined {
  return items?.map((item) => ({
    ...item,
    bytes_sent: item.bytes_total,
    completed: true,
  }));
}

function startOrMergeSendTransfer(
  transferId: string,
  peerDeviceId: string,
  bytesTotal?: number,
  peer?: PeerIdentity,
  files?: FileMetadataInfo[],
) {
  if (retiredTransferIds.has(transferId)) {
    // The transfer ended before its files were recorded, so nothing else releases them.
    if (files) releaseFiles(files);
    return;
  }
  setTransfers(transferId, (prev) => {
    const status = isTerminal(prev?.status)
      ? prev.status
      : prev?.status === "sending"
        ? "sending"
        : "waiting_approval";
    return {
      transfer_id: transferId,
      peer_device_id: peerDeviceId || prev?.peer_device_id || "",
      peer: peer ?? prev?.peer,
      direction: "send",
      status,
      percent: prev?.percent ?? 0,
      bytes_sent: prev?.bytes_sent ?? 0,
      bytes_total: prev && prev.bytes_total > 0 ? prev.bytes_total : (bytesTotal ?? 0),
      speed_bps: prev?.speed_bps,
      silent: prev?.silent,
      error: prev?.error,
      completed_at: prev?.completed_at,
      item_names: files?.map((file) => file.name) ?? prev?.item_names,
      items: prev?.items,
      files: files ?? prev?.files,
    };
  });
}

function startOrMergeReceiveTransfer(request: IncomingRequest) {
  if (retiredTransferIds.has(request.transfer_id)) return;
  setTransfers(request.transfer_id, (prev) => ({
    transfer_id: request.transfer_id,
    peer_device_id: request.sender_device_id,
    peer: getIncomingPeerIdentity(request),
    direction: "receive",
    status: isTerminal(prev?.status) ? prev.status : "receiving",
    percent: prev?.percent ?? 0,
    bytes_sent: prev?.bytes_sent ?? 0,
    bytes_total: prev && prev.bytes_total > 0 ? prev.bytes_total : request.total_size,
    item_count: request.item_count,
    speed_bps: prev?.speed_bps,
    silent: prev?.silent,
    error: prev?.error,
    completed_at: prev?.completed_at,
    current_item_name: prev?.current_item_name,
    items: prev?.items,
  }));
}

function getIncomingPeerIdentity(request: IncomingRequest): PeerIdentity {
  if (request.sender?.device_id === request.sender_device_id) return request.sender;
  return {
    device_id: request.sender_device_id,
    display_name: request.sender_device_id.slice(0, 8),
    hostname: "",
    platform: "unknown",
  };
}

function getUndiscoveredTransferPeers(discoveredIds: Iterable<string>): PeerIdentity[] {
  const discovered = new Set(discoveredIds);
  const result = new Map<string, PeerIdentity>();
  for (const transfer of Object.values(transfers)) {
    if (transfer.peer && !discovered.has(transfer.peer_device_id)) {
      result.set(transfer.peer_device_id, transfer.peer);
    }
  }
  return [...result.values()];
}

function clearTransfer(transferId: string) {
  retireTransferId(transferId);
  setTransfers(
    produce((state) => {
      delete state[transferId];
    }),
  );
}

function releaseFiles(files: FileMetadataInfo[]) {
  void releaseSelectedFiles(files.map((file) => file.path)).catch((error) => {
    console.error("Could not release selected files", error);
  });
}

function dismissPeerTransfer(transferId: string) {
  if (retrying.has(transferId)) return;
  const transfer = transfers[transferId];
  if (canRetry(transfer)) releaseFiles(transfer.files ?? []);
  clearTransfer(transferId);
}

/** Send the files of a failed transfer again. The new transfer replaces the failed one. */
async function retrySendTransfer(transferId: string, send: (paths: string[]) => Promise<string>) {
  const failed = transfers[transferId];
  if (!canRetry(failed) || retrying.has(transferId)) return;
  const { bytes_total, peer, peer_device_id } = failed;
  const files = (failed.files ?? []).map((file) => ({ ...file }));
  retrying.add(transferId);
  try {
    const nextId = await send(files.map((file) => file.path));
    clearTransfer(transferId);
    startSendTransfer(nextId, bytes_total, peer_device_id, peer, files);
  } finally {
    retrying.delete(transferId);
  }
}

// Register start before progress so a fast transfer is attributed to its sender
// before a progress event needs to create a fallback record.
listen<{ transfer_id: string; peer_device_id: string }>("transfer:send-started", (event) => {
  if (retiredTransferIds.has(event.payload.transfer_id)) return;
  startOrMergeSendTransfer(event.payload.transfer_id, event.payload.peer_device_id);
});

listen<{ transfer_id: string }>("transfer:send-accepted", (event) => {
  if (retiredTransferIds.has(event.payload.transfer_id)) return;
  setTransfers(event.payload.transfer_id, (prev) =>
    prev && !isTerminal(prev.status)
      ? {
          ...prev,
          status: "sending",
        }
      : prev,
  );
});

listen<TransferProgress>("transfer:progress", (event) => {
  const progress = event.payload;
  if (retiredTransferIds.has(progress.transfer_id)) return;
  const request = findIncomingRequest(progress.transfer_id);
  setTransfers(progress.transfer_id, (prev) => {
    if (isTerminal(prev?.status)) {
      if (!prev) return prev;
      const items = mergeItemProgress(
        mergeItemDescriptors(prev.items, progress.items),
        progress.item_progress,
      );
      return prev.status === "complete" && items
        ? { ...prev, items: completeItems(items) }
        : items
          ? { ...prev, items }
          : prev;
    }
    return {
      ...(prev ?? {
        transfer_id: progress.transfer_id,
        peer_device_id: request?.sender_device_id ?? "",
        peer: request ? getIncomingPeerIdentity(request) : undefined,
        direction: "receive" as const,
        status: "receiving" as const,
        percent: 0,
        bytes_sent: 0,
        bytes_total: request?.total_size ?? 0,
        item_count: request?.item_count,
      }),
      status: prev?.direction === "send" ? "sending" : (prev?.status ?? "receiving"),
      percent: progress.percent,
      bytes_sent: progress.bytes_sent,
      bytes_total: progress.bytes_total,
      speed_bps: progress.speed_bps,
      items: mergeItemProgress(
        mergeItemDescriptors(prev?.items, progress.items),
        progress.item_progress,
      ),
      current_item_name:
        prev?.direction === "send"
          ? prev.current_item_name
          : (progress.item_name ?? prev?.current_item_name),
    };
  });
});

listen<{ transfer_id: string; silent: boolean }>("transfer:silent", (event) => {
  if (transfers[event.payload.transfer_id])
    setTransfers(event.payload.transfer_id, "silent", event.payload.silent);
});

listen<IncomingRequest>("transfer:incoming", (event) => {
  const request = event.payload;
  if (retiredTransferIds.has(request.transfer_id)) return;
  if (hasIncomingRequest(request.transfer_id) || respondingTo.has(request.transfer_id)) return;
  if (acceptedEarly.delete(request.transfer_id)) {
    startOrMergeReceiveTransfer(request);
    return;
  }
  if (incomingRequest.current === null) setIncomingRequest("current", request);
  else setIncomingRequest("queue", (queue) => [...queue, request]);
});

// The answer may come from a notification while the dialog still asks.
listen<string>("transfer:accepted", (event) => {
  const transferId = event.payload;
  const request = findIncomingRequest(transferId) ?? answeredLate.get(transferId);
  if (!request) {
    if (!transfers[transferId] && !retiredTransferIds.has(transferId)) {
      acceptedEarly.add(transferId);
    }
    return;
  }
  startOrMergeReceiveTransfer(request);
  // An answer given in the dialog removes its own request when it returns.
  if (!respondingTo.has(transferId)) settleIncomingRequest(transferId);
});

listen<{ transfer_id: string; bytes_sent: number }>("transfer:send-complete", (event) => {
  setTransfers(event.payload.transfer_id, (prev) =>
    prev && !isTerminal(prev.status)
      ? {
          ...prev,
          status: "complete",
          percent: 100,
          bytes_sent: event.payload.bytes_sent,
          items: completeItems(prev.items),
          completed_at: Date.now(),
        }
      : prev,
  );
});

listen<{ transfer_id: string; error: string }>("transfer:send-error", (event) => {
  setTransfers(event.payload.transfer_id, (prev) =>
    prev && !isTerminal(prev.status)
      ? {
          ...prev,
          status: "error",
          error: event.payload.error,
          completed_at: Date.now(),
        }
      : prev,
  );
});

listen<{ transfer_id: string; error: string }>("transfer:receive-error", (event) => {
  if (retiredTransferIds.has(event.payload.transfer_id)) return;
  const request = findIncomingRequest(event.payload.transfer_id);
  setTransfers(event.payload.transfer_id, (prev) => {
    if (prev) {
      if (isTerminal(prev.status)) return prev;
      return {
        ...prev,
        status: "error",
        error: event.payload.error,
        completed_at: Date.now(),
      };
    }
    if (!request) return prev;
    return {
      transfer_id: event.payload.transfer_id,
      peer_device_id: request.sender_device_id,
      peer: getIncomingPeerIdentity(request),
      direction: "receive",
      status: "error",
      percent: 0,
      bytes_sent: 0,
      bytes_total: request.total_size,
      item_count: request.item_count,
      error: event.payload.error,
      completed_at: Date.now(),
    };
  });
  settleIncomingRequest(event.payload.transfer_id);
});

listen<{ transfer_id: string; items_received: number; bytes_received: number }>(
  "transfer:complete",
  (event) => {
    const transferId = event.payload.transfer_id;
    if (retiredTransferIds.has(transferId)) return;
    const request = findIncomingRequest(transferId);
    setTransfers(transferId, (prev) => {
      if (prev) {
        if (isTerminal(prev.status)) return prev;
        return {
          ...prev,
          status: "complete",
          percent: 100,
          bytes_sent: event.payload.bytes_received,
          completed_at: Date.now(),
          items: completeItems(prev.items),
        };
      }
      if (!request) return prev;
      return {
        transfer_id: transferId,
        peer_device_id: request.sender_device_id,
        peer: getIncomingPeerIdentity(request),
        direction: "receive",
        status: "complete",
        percent: 100,
        bytes_sent: event.payload.bytes_received,
        bytes_total: request.total_size,
        item_count: request.item_count,
        items: completeItems(undefined),
        completed_at: Date.now(),
      };
    });
    settleIncomingRequest(transferId);
  },
);

listen<string>("transfer:rejected", (event) => {
  const transferId = event.payload;
  settleIncomingRequest(transferId);
  setTransfers(transferId, (prev) =>
    prev && !isTerminal(prev.status)
      ? {
          ...prev,
          status: "rejected",
          error: "Transfer rejected or expired.",
          completed_at: Date.now(),
        }
      : prev,
  );
});

listen<string>("transfer:cancelled", (event) => {
  settleIncomingRequest(event.payload);
  clearTransfer(event.payload);
});

function startSendTransfer(
  transferId: string,
  bytesTotal: number,
  peerDeviceId: string,
  peer?: PeerIdentity,
  files?: FileMetadataInfo[],
) {
  startOrMergeSendTransfer(transferId, peerDeviceId, bytesTotal, peer, files);
}

async function respondToIncoming(accepted: boolean) {
  const request = incomingRequest.current;
  if (!request || respondingTo.has(request.transfer_id)) return;
  const transferId = request.transfer_id;
  respondingTo.add(transferId);
  try {
    const counted = await respondTransfer(transferId, accepted);
    // Once the request has ended, or its transfer has started, its event did the rest.
    if (hasIncomingRequest(transferId) && !transfers[transferId]) {
      if (!counted) answeredLate.set(transferId, request);
      else if (accepted) startOrMergeReceiveTransfer(request);
    }
    removeIncomingRequest(transferId);
  } finally {
    respondingTo.delete(transferId);
    // The request may have been accepted elsewhere while this answer failed.
    if (transfers[transferId]) removeIncomingRequest(transferId);
  }
}

async function acceptIncoming() {
  await respondToIncoming(true);
}

async function rejectIncoming() {
  await respondToIncoming(false);
}

async function abortTransfer(transferId: string) {
  try {
    await cancelNativeTransfer(transferId);
  } catch (error) {
    console.error(`Could not cancel transfer ${transferId}`, error);
  }
}

export {
  incomingRequest,
  transfers,
  abortTransfer,
  acceptIncoming,
  clearTransfer,
  dismissPeerTransfer,
  getPeerTransfers,
  getUndiscoveredTransferPeers,
  rejectIncoming,
  retrySendTransfer,
  startSendTransfer,
};
