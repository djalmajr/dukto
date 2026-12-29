import { beforeAll, beforeEach, expect, mock, test } from "bun:test";

type Store = typeof import("./transfers");

const handlers = new Map<string, (event: { payload: unknown }) => void>();
const released: string[][] = [];
let store: Store;

const emit = (name: string, payload: unknown) => handlers.get(name)?.({ payload });
const files = (...names: string[]) =>
  names.map((name) => ({ is_dir: false, name, path: `/selected/${name}`, size: 5 }));
const slot = (peerId: string) => store.getPeerTransfers(peerId)?.[0];

function failSend(transferId: string, peerId: string, ...names: string[]) {
  emit("transfer:send-started", { transfer_id: transferId, peer_device_id: peerId });
  store.startSendTransfer(transferId, 10, peerId, undefined, files(...names));
  emit("transfer:send-error", { transfer_id: transferId, error: "connection lost" });
}

beforeAll(async () => {
  mock.module("@tauri-apps/api/event", () => ({
    listen: async (name: string, callback: (event: { payload: unknown }) => void) => {
      handlers.set(name, callback);
      return () => handlers.delete(name);
    },
  }));
  mock.module("@tauri-apps/api/core", () => ({
    invoke: async (command: string, args: { paths: string[] }) => {
      if (command === "release_selected_files") released.push(args.paths);
    },
  }));
  // The query loads a separate store, so its listeners use the mocks above even when
  // another test file loaded the store first.
  const isolatedStore = "./transfers?retry";
  store = await import(isolatedStore);
});

beforeEach(() => {
  released.length = 0;
});

test("a failed send is repeated with the same files and replaces the failed entry", async () => {
  failSend("retry-1", "peer-retry", "a.pdf", "b.jpg");
  expect(slot("peer-retry")).toMatchObject({ status: "error", retryable: true });

  const sent: string[][] = [];
  await store.retrySendTransfer("retry-1", async (paths) => {
    sent.push(paths);
    return "retry-2";
  });

  expect(sent).toEqual([["/selected/a.pdf", "/selected/b.jpg"]]);
  expect(store.getPeerTransfers("peer-retry")).toHaveLength(1);
  expect(slot("peer-retry")).toMatchObject({
    id: "retry-2",
    status: "waiting_approval",
    bytesTotal: 10,
    itemNames: ["a.pdf", "b.jpg"],
    retryable: false,
  });
  // Mutation captured: releasing on retry deletes files that the new transfer is about to read.
  expect(released).toEqual([]);

  // The repeated transfer can fail and be repeated again.
  emit("transfer:send-error", { transfer_id: "retry-2", error: "connection lost" });
  expect(slot("peer-retry")).toMatchObject({ status: "error", retryable: true });
  store.dismissPeerTransfer("retry-2");
  expect(released).toEqual([["/selected/a.pdf", "/selected/b.jpg"]]);
});

test("repeated activation sends once and dismissing cannot release files being sent", async () => {
  failSend("double-1", "peer-double", "a.pdf");
  let finish!: (transferId: string) => void;
  let sends = 0;
  const send = () => {
    sends += 1;
    return new Promise<string>((resolve) => {
      finish = resolve;
    });
  };

  const first = store.retrySendTransfer("double-1", send);
  await store.retrySendTransfer("double-1", send);
  store.dismissPeerTransfer("double-1");
  finish("double-2");
  await first;

  // Mutation captured: without the in-flight guard, a double tap starts two transfers.
  expect(sends).toBe(1);
  expect(released).toEqual([]);
  expect(slot("peer-double")).toMatchObject({ id: "double-2", status: "waiting_approval" });
  emit("transfer:cancelled", "double-2");
});

test("a retry that cannot start keeps the failed entry available", async () => {
  failSend("offline-1", "peer-offline", "a.pdf");
  await expect(
    store.retrySendTransfer("offline-1", async () => {
      throw new Error("Peer has no usable IPv4 address");
    }),
  ).rejects.toThrow("Peer has no usable IPv4 address");
  expect(slot("peer-offline")).toMatchObject({ id: "offline-1", retryable: true });
  expect(released).toEqual([]);
  store.dismissPeerTransfer("offline-1");
  expect(released).toEqual([["/selected/a.pdf"]]);
});

test("a send that fails before its files are recorded can still be repeated or released", () => {
  emit("transfer:send-started", { transfer_id: "early-1", peer_device_id: "peer-early" });
  emit("transfer:send-error", { transfer_id: "early-1", error: "connection lost" });
  expect(slot("peer-early")).toMatchObject({ status: "error", retryable: false });
  store.startSendTransfer("early-1", 5, "peer-early", undefined, files("a.pdf"));
  expect(slot("peer-early")).toMatchObject({ status: "error", retryable: true });
  store.dismissPeerTransfer("early-1");
  expect(released).toEqual([["/selected/a.pdf"]]);

  emit("transfer:send-started", { transfer_id: "early-2", peer_device_id: "peer-early" });
  emit("transfer:send-error", { transfer_id: "early-2", error: "connection lost" });
  store.dismissPeerTransfer("early-2");
  // Mutation captured: ignoring a dismissed transfer here leaks its selected files.
  store.startSendTransfer("early-2", 5, "peer-early", undefined, files("b.pdf"));
  expect(store.getPeerTransfers("peer-early")).toBeUndefined();
  expect(released.at(-1)).toEqual(["/selected/b.pdf"]);
});

test("only failed outgoing transfers can be repeated", async () => {
  emit("transfer:send-started", { transfer_id: "done-1", peer_device_id: "peer-done" });
  store.startSendTransfer("done-1", 5, "peer-done", undefined, files("a.pdf"));
  expect(slot("peer-done")).toMatchObject({ retryable: false });
  emit("transfer:send-complete", { transfer_id: "done-1", bytes_sent: 5 });
  expect(slot("peer-done")).toMatchObject({ status: "complete", retryable: false });

  const send = mock(async () => "unexpected");
  await store.retrySendTransfer("done-1", send);
  await store.retrySendTransfer("unknown", send);
  expect(send).not.toHaveBeenCalled();
  store.dismissPeerTransfer("done-1");
  // The native side already released the files of a completed transfer.
  expect(released).toEqual([]);
});
