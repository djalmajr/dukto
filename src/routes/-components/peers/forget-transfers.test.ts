import { afterEach, expect, mock, test } from "bun:test";

const handlers = new Map<string, (event: { payload: unknown }) => void>();
const released: unknown[] = [];
mock.module("@tauri-apps/api/event", () => ({
  listen: async (name: string, callback: (event: { payload: unknown }) => void) => {
    handlers.set(name, callback);
    return () => undefined;
  },
}));
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: { paths?: string[] }) => {
    if (command === "release_selected_files") released.push(args.paths);
    return command === "get_peers" ? [] : undefined;
  },
}));
const { getPeerTransfers, startSendTransfer } = await import("~/routes/-stores/transfers");
const { peers } = await import("~/stores/peers");
const { forgetTransfers } = await import("./forget-transfers");

const emit = (name: string, payload: unknown) => handlers.get(name)?.({ payload });
const send = (id: string, peerId: string) =>
  startSendTransfer(id, 1, peerId, undefined, [
    { is_dir: false, name: id, path: `/selected/${id}`, size: 1 },
  ]);

afterEach(() => {
  mock.restore();
});

test("a disconnected device loses its transfers and only releases files that nobody released", async () => {
  send("sent", "far");
  emit("transfer:send-complete", { transfer_id: "sent", bytes_sent: 1 });
  send("running", "far");
  send("elsewhere", "other");

  forgetTransfers("far");
  // The native side reports the end of the running send after the card left.
  emit("transfer:send-error", { transfer_id: "running", error: "connection lost" });

  expect(getPeerTransfers("far")).toBeUndefined();
  expect(getPeerTransfers("other")?.map((slot) => slot.id)).toEqual(["elsewhere"]);
  expect(released).toEqual([["/selected/running"]]);
});

test("a device that is also on the local network keeps its transfers", () => {
  emit("peer:found", {
    device_id: "near",
    display_name: "Near",
    hostname: "near",
    platform: "linux",
    addresses: ["192.168.0.9"],
    port: 4242,
    protocol_version: "0.2",
  });
  expect(peers.near).toBeDefined();
  send("local", "near");

  forgetTransfers("near");

  expect(getPeerTransfers("near")?.map((slot) => slot.id)).toEqual(["local"]);
});
