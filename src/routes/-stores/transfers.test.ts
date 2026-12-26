import { expect, mock, test } from "bun:test";

const files = (...names: string[]) =>
  names.map((name) => ({ is_dir: false, name, path: `/selected/${name}`, size: 1 }));

test("keeps concurrent transfers independent and incoming approvals ordered and recoverable", async () => {
  const handlers = new Map<string, (event: { payload: unknown }) => void>();
  const calls: Array<{ command: string; args: Record<string, unknown> }> = [];
  let finishFirstResponse!: () => void;
  const firstResponse = new Promise<void>((resolve) => {
    finishFirstResponse = resolve;
  });
  let finishZeroByteResponse!: () => void;
  const zeroByteResponse = new Promise<void>((resolve) => {
    finishZeroByteResponse = resolve;
  });
  let rejectNextResponse = false;
  mock.module("@tauri-apps/api/event", () => ({
    listen: async (name: string, callback: (event: { payload: unknown }) => void) => {
      handlers.set(name, callback);
      return () => handlers.delete(name);
    },
  }));
  mock.module("@tauri-apps/api/core", () => ({
    invoke: async (command: string, args: Record<string, unknown>) => {
      calls.push({ command, args });
      if (command === "respond_transfer" && args.transferId === "incoming-1") {
        await firstResponse;
      }
      if (command === "respond_transfer" && args.transferId === "zero-byte") {
        await zeroByteResponse;
      }
      if (command === "respond_transfer" && rejectNextResponse) {
        rejectNextResponse = false;
        throw new Error("temporary response failure");
      }
      // These answers all count.
      return command === "respond_transfer" ? true : undefined;
    },
  }));

  const emit = (name: string, payload: unknown) => handlers.get(name)?.({ payload });
  const request = (
    transfer_id: string,
    sender_device_id = `peer-${transfer_id}`,
    total_size = 100,
  ) => ({
    transfer_id,
    sender_device_id,
    sender: {
      device_id: sender_device_id,
      display_name: `user-${transfer_id}`,
      hostname: `${transfer_id}.local`,
      platform: "windows",
    },
    item_count: 1,
    total_size,
  });
  try {
    const store = await import("./transfers");
    emit("transfer:incoming", request("incoming-1"));
    emit("transfer:incoming", request("incoming-2"));
    emit("transfer:incoming", request("incoming-3"));
    expect(store.incomingRequest.current?.transfer_id).toBe("incoming-1");
    expect(store.incomingRequest.queue.map((item) => item.transfer_id)).toEqual([
      "incoming-2",
      "incoming-3",
    ]);

    const pendingAccept = store.acceptIncoming();
    expect(calls.at(-1)).toEqual({
      command: "respond_transfer",
      args: { transferId: "incoming-1", accepted: true },
    });
    // A repeated click while the native response is pending cannot approve a later request.
    await store.acceptIncoming();
    emit("transfer:incoming", request("incoming-4"));
    expect(store.incomingRequest.current?.transfer_id).toBe("incoming-1");
    expect(store.incomingRequest.queue.map((item) => item.transfer_id)).toEqual([
      "incoming-2",
      "incoming-3",
      "incoming-4",
    ]);
    finishFirstResponse();
    await pendingAccept;
    expect(store.incomingRequest.current?.transfer_id).toBe("incoming-2");
    expect(store.transfers["incoming-1"]).toMatchObject({
      peer_device_id: "peer-incoming-1",
      peer: {
        device_id: "peer-incoming-1",
        display_name: "user-incoming-1",
        hostname: "incoming-1.local",
        platform: "windows",
      },
      direction: "receive",
      status: "receiving",
    });
    const transientPeer = store.getUndiscoveredTransferPeers([])[0];
    expect(transientPeer).toEqual({
      device_id: "peer-incoming-1",
      display_name: "user-incoming-1",
      hostname: "incoming-1.local",
      platform: "windows",
    });
    expect(store.getUndiscoveredTransferPeers(["peer-incoming-1"])).toEqual([]);

    rejectNextResponse = true;
    await expect(store.rejectIncoming()).rejects.toThrow("temporary response failure");
    expect(store.incomingRequest.current?.transfer_id).toBe("incoming-2");
    expect(store.incomingRequest.queue.map((item) => item.transfer_id)).toEqual([
      "incoming-3",
      "incoming-4",
    ]);
    await store.rejectIncoming();
    expect(store.incomingRequest.current?.transfer_id).toBe("incoming-3");
    await store.acceptIncoming();
    expect(store.incomingRequest.current?.transfer_id).toBe("incoming-4");
    expect(store.transfers["incoming-3"]?.status).toBe("receiving");

    emit("transfer:progress", {
      transfer_id: "incoming-1",
      bytes_sent: 0,
      bytes_total: 100,
      speed_bps: 0,
      percent: 0,
      item_name: "large.mov",
    });
    emit("transfer:silent", { transfer_id: "incoming-1", silent: true });
    expect(store.getPeerTransfers("peer-incoming-1")?.[0]?.silent).toBe(true);
    emit("transfer:silent", { transfer_id: "incoming-1", silent: false });
    expect(store.getPeerTransfers("peer-incoming-1")?.[0]?.silent).toBe(false);
    // A transfer that left the screen does not come back.
    emit("transfer:silent", { transfer_id: "unknown", silent: true });
    expect(store.transfers.unknown).toBeUndefined();

    // Mutation captured: dropping item_name from receive progress hides the file being received.
    expect(store.getPeerTransfers("peer-incoming-1")?.[0]?.currentItemName).toBe("large.mov");
    emit("transfer:progress", {
      transfer_id: "incoming-1",
      bytes_sent: 30,
      bytes_total: 100,
      speed_bps: 5,
      percent: 30,
    });
    expect(store.getPeerTransfers("peer-incoming-1")?.[0]?.currentItemName).toBe("large.mov");
    emit("transfer:progress", {
      transfer_id: "incoming-1",
      bytes_sent: 30,
      bytes_total: 100,
      speed_bps: 5,
      percent: 30,
      item_name: "next.txt",
    });
    expect(store.getPeerTransfers("peer-incoming-1")?.[0]?.currentItemName).toBe("next.txt");
    emit("transfer:progress", {
      transfer_id: "incoming-3",
      bytes_sent: 20,
      bytes_total: 100,
      speed_bps: 4,
      percent: 20,
      items: [
        {
          item_id: "received-item",
          name: "same-name.txt",
          kind: "File",
          size_bytes: 20,
          item_count: 1,
        },
        {
          item_id: "pending-item",
          name: "same-name.txt",
          kind: "File",
          size_bytes: 80,
          item_count: 1,
        },
      ],
      item_progress: {
        item_id: "received-item",
        bytes_sent: 20,
        bytes_total: 20,
        completed: true,
      },
    });
    emit("transfer:progress", {
      transfer_id: "incoming-3",
      bytes_sent: 20,
      bytes_total: 100,
      speed_bps: 4,
      percent: 20,
      item_progress: {
        item_id: "pending-item",
        bytes_sent: 20,
        bytes_total: 80,
        completed: false,
      },
    });
    emit("transfer:receive-error", { transfer_id: "incoming-3", error: "disk full" });
    expect(store.getPeerTransfers("peer-incoming-1")?.[0]).toMatchObject({
      status: "active",
      percent: 30,
    });
    expect(store.getUndiscoveredTransferPeers([])[0]).toBe(transientPeer);
    expect(store.getPeerTransfers("peer-incoming-3")?.[0]).toMatchObject({
      status: "error",
      errorMsg: "disk full",
      items: [
        { item_id: "received-item", completed: true },
        { item_id: "pending-item", bytes_sent: 20, completed: false },
      ],
    });
    emit("transfer:complete", {
      transfer_id: "incoming-3",
      items_received: 1,
      bytes_received: 100,
    });
    expect(store.getPeerTransfers("peer-incoming-3")?.[0]).toMatchObject({
      status: "error",
      errorMsg: "disk full",
    });

    // A timeout/rejection for a queued request removes only that request.
    emit("transfer:incoming", request("incoming-5"));
    emit("transfer:rejected", "incoming-5");
    expect(store.incomingRequest.current?.transfer_id).toBe("incoming-4");
    expect(store.incomingRequest.queue).toEqual([]);
    emit("transfer:rejected", "incoming-4");
    expect(store.incomingRequest.current).toBeNull();

    // Cancellation removes just its incoming request and retires the ID against duplicates.
    emit("transfer:incoming", request("waiting-receive-1"));
    emit("transfer:incoming", request("waiting-receive-2"));
    emit("transfer:cancelled", "waiting-receive-2");
    expect(store.incomingRequest.current?.transfer_id).toBe("waiting-receive-1");
    expect(store.incomingRequest.queue).toEqual([]);
    emit("transfer:incoming", request("waiting-receive-2"));
    expect(store.incomingRequest.queue).toEqual([]);
    emit("transfer:cancelled", "waiting-receive-1");
    expect(store.incomingRequest.current).toBeNull();
    emit("transfer:incoming", request("waiting-receive-1"));
    expect(store.incomingRequest.current).toBeNull();

    // A zero-byte receive can complete while the accept command is still resolving.
    emit("transfer:incoming", request("zero-byte", "peer-zero-byte", 0));
    const pendingZeroByteAccept = store.acceptIncoming();
    emit("transfer:complete", {
      transfer_id: "zero-byte",
      items_received: 0,
      bytes_received: 0,
    });
    expect(store.incomingRequest.current).toBeNull();
    expect(store.getPeerTransfers("peer-zero-byte")?.[0]).toMatchObject({
      status: "complete",
      percent: 100,
      bytesSent: 0,
      bytesTotal: 0,
    });
    finishZeroByteResponse();
    await pendingZeroByteAccept;
    expect(store.getPeerTransfers("peer-zero-byte")?.[0]).toMatchObject({
      status: "complete",
      percent: 100,
    });

    emit("transfer:send-started", { transfer_id: "send-large", peer_device_id: "host-a" });
    emit("transfer:progress", {
      transfer_id: "send-large",
      bytes_sent: 40,
      bytes_total: 100,
      speed_bps: 10,
      percent: 40,
    });
    emit("transfer:send-started", { transfer_id: "send-parallel", peer_device_id: "host-b" });
    emit("transfer:progress", {
      transfer_id: "send-parallel",
      bytes_sent: 25,
      bytes_total: 100,
      speed_bps: 8,
      percent: 25,
    });
    store.startSendTransfer("send-large", 100, "host-a", undefined, files("large.mov"));
    store.startSendTransfer(
      "send-parallel",
      100,
      "host-b",
      undefined,
      files("notes.txt", "photos"),
    );
    expect(store.getPeerTransfers("host-a")?.[0]).toMatchObject({
      status: "active",
      percent: 40,
      bytesSent: 40,
      itemNames: ["large.mov"],
    });
    expect(store.getPeerTransfers("host-b")?.[0]).toMatchObject({
      status: "active",
      percent: 25,
      bytesSent: 25,
    });
    const sendPeer = {
      device_id: "host-a",
      display_name: "remote host",
      hostname: "remote.local",
      platform: "linux",
    };
    store.startSendTransfer("send-large", 100, "host-a", sendPeer);
    expect(store.getUndiscoveredTransferPeers([])).toContainEqual(sendPeer);
    expect(store.getUndiscoveredTransferPeers(["host-a"])).not.toContainEqual(sendPeer);

    emit("transfer:send-complete", { transfer_id: "send-parallel", bytes_sent: 100 });
    store.startSendTransfer("send-parallel", 100, "host-b");
    emit("transfer:send-error", { transfer_id: "send-large", error: "connection lost" });
    expect(store.getPeerTransfers("host-a")?.[0]).toMatchObject({ status: "error" });
    expect(store.getPeerTransfers("host-b")?.[0]).toMatchObject({
      status: "complete",
      percent: 100,
      itemNames: ["notes.txt", "photos"],
    });
    store.dismissPeerTransfer("send-parallel");
    expect(store.getPeerTransfers("host-b")).toBeUndefined();
    emit("transfer:send-started", { transfer_id: "send-fast", peer_device_id: "host-b" });
    emit("transfer:send-complete", { transfer_id: "send-fast", bytes_sent: 1 });
    store.startSendTransfer("send-fast", 1, "host-b", undefined, files("quick.txt"));
    expect(store.getPeerTransfers("host-b")?.[0]).toMatchObject({
      status: "complete",
      itemNames: ["quick.txt"],
    });
    store.dismissPeerTransfer("send-fast");

    emit("transfer:send-started", { transfer_id: "cancel-one", peer_device_id: "host-a" });
    emit("transfer:send-started", { transfer_id: "cancel-two", peer_device_id: "host-a" });
    await store.abortTransfer("cancel-one");
    expect(calls.at(-1)).toEqual({
      command: "cancel_transfer",
      args: { transferId: "cancel-one" },
    });
    expect(store.getPeerTransfers("host-a")?.map((item) => item.id)).toContain("cancel-one");
    emit("transfer:cancelled", "cancel-one");
    expect(store.getPeerTransfers("host-a")?.map((item) => item.id)).not.toContain("cancel-one");
    expect(store.getPeerTransfers("host-a")?.map((item) => item.id)).toContain("cancel-two");
    emit("transfer:progress", {
      transfer_id: "cancel-one",
      bytes_sent: 99,
      bytes_total: 100,
      speed_bps: 5,
      percent: 99,
    });
    expect(store.transfers["cancel-one"]).toBeUndefined();
    store.startSendTransfer("cancel-one", 100, "host-a");
    emit("transfer:send-started", { transfer_id: "cancel-one", peer_device_id: "host-a" });
    expect(store.transfers["cancel-one"]).toBeUndefined();
    store.dismissPeerTransfer("incoming-1");
    expect(store.getUndiscoveredTransferPeers([])).not.toContainEqual({
      device_id: "peer-incoming-1",
      display_name: "user-incoming-1",
      hostname: "incoming-1.local",
      platform: "windows",
    });

    // Outgoing transfer enters waiting_approval until remote peer accepts
    emit("transfer:send-started", { transfer_id: "send-waiting", peer_device_id: "host-waiting" });
    store.startSendTransfer("send-waiting", 500, "host-waiting");
    expect(store.getPeerTransfers("host-waiting")?.[0]).toMatchObject({
      id: "send-waiting",
      status: "waiting_approval",
      bytesTotal: 500,
      bytesSent: 0,
      percent: 0,
    });

    // Upon remote acceptance, status transitions to active
    emit("transfer:send-accepted", { transfer_id: "send-waiting" });
    expect(store.getPeerTransfers("host-waiting")?.[0]).toMatchObject({
      id: "send-waiting",
      status: "active",
    });

    // Outgoing transfer rejected while waiting transitions to error
    emit("transfer:send-started", {
      transfer_id: "send-rejected",
      peer_device_id: "host-rejected",
    });
    store.startSendTransfer("send-rejected", 300, "host-rejected");
    expect(store.getPeerTransfers("host-rejected")?.[0]).toMatchObject({
      id: "send-rejected",
      status: "waiting_approval",
    });
    emit("transfer:send-error", {
      transfer_id: "send-rejected",
      error: "Transfer rejected by receiver",
    });
    expect(store.getPeerTransfers("host-rejected")?.[0]).toMatchObject({
      id: "send-rejected",
      status: "error",
      errorMsg: "Transfer rejected by receiver",
    });
    // Item descriptors keep same-named selections independent and expose folder and empty-item progress.
    emit("transfer:send-started", { transfer_id: "send-items", peer_device_id: "host-items" });
    store.startSendTransfer("send-items", 12200000, "host-items");
    const itemDescriptors = [
      {
        item_id: "file-a",
        name: "README.md",
        kind: "File" as const,
        size_bytes: 200,
        item_count: 1,
      },
      {
        item_id: "file-b",
        name: "README.md",
        kind: "File" as const,
        size_bytes: 200,
        item_count: 1,
      },
      {
        item_id: "folder-a",
        name: "css",
        kind: "Directory" as const,
        size_bytes: 1000,
        item_count: 3,
      },
      {
        item_id: "empty-a",
        name: "empty.txt",
        kind: "File" as const,
        size_bytes: 0,
        item_count: 1,
      },
    ];
    emit("transfer:progress", {
      transfer_id: "send-items",
      bytes_sent: 200,
      bytes_total: 12200000,
      speed_bps: 100,
      percent: 1,
      items: itemDescriptors,
      item_progress: {
        item_id: "file-a",
        bytes_sent: 200,
        bytes_total: 200,
        completed: true,
      },
    });
    emit("transfer:progress", {
      transfer_id: "send-items",
      bytes_sent: 700,
      bytes_total: 12200000,
      speed_bps: 100,
      percent: 2,
      item_progress: {
        item_id: "folder-a",
        bytes_sent: 500,
        bytes_total: 1000,
        completed: false,
      },
    });
    emit("transfer:progress", {
      transfer_id: "send-items",
      bytes_sent: 700,
      bytes_total: 12200000,
      speed_bps: 100,
      percent: 2,
      item_progress: {
        item_id: "empty-a",
        bytes_sent: 0,
        bytes_total: 0,
        completed: true,
      },
    });
    const itemTransfer = store.getPeerTransfers("host-items")?.[0];
    expect(itemTransfer?.items?.map((item) => item.item_id)).toEqual([
      "file-a",
      "file-b",
      "folder-a",
      "empty-a",
    ]);
    expect(itemTransfer?.items).toEqual([
      { ...itemDescriptors[0], bytes_sent: 200, bytes_total: 200, completed: true },
      { ...itemDescriptors[1], bytes_sent: 0, bytes_total: 200, completed: false },
      { ...itemDescriptors[2], bytes_sent: 500, bytes_total: 1000, completed: false },
      { ...itemDescriptors[3], bytes_sent: 0, bytes_total: 0, completed: true },
    ]);

    // A completed transfer marks all known items, and late descriptor merges retain the terminal state.
    emit("transfer:send-complete", { transfer_id: "send-items", bytes_sent: 12200000 });
    emit("transfer:progress", {
      transfer_id: "send-items",
      bytes_sent: 12200000,
      bytes_total: 12200000,
      speed_bps: 0,
      percent: 100,
      items: [
        {
          item_id: "late-item",
          name: "later.txt",
          kind: "File",
          size_bytes: 42,
          item_count: 1,
        },
      ],
      item_progress: {
        item_id: "late-item",
        bytes_sent: 42,
        bytes_total: 42,
        completed: true,
      },
    });
    expect(store.getPeerTransfers("host-items")?.[0]?.items?.every((item) => item.completed)).toBe(
      true,
    );

    // The same filename in a concurrent transfer remains isolated by item_id and transfer_id.
    emit("transfer:send-started", {
      transfer_id: "send-items-other",
      peer_device_id: "host-items-other",
    });
    store.startSendTransfer("send-items-other", 200, "host-items-other");
    emit("transfer:progress", {
      transfer_id: "send-items-other",
      bytes_sent: 0,
      bytes_total: 200,
      speed_bps: 0,
      percent: 0,
      items: [{ ...itemDescriptors[1], item_id: "other-file" }],
      item_progress: {
        item_id: "other-file",
        bytes_sent: 0,
        bytes_total: 200,
        completed: false,
      },
    });
    expect(store.getPeerTransfers("host-items-other")?.[0]?.items?.[0]).toMatchObject({
      item_id: "other-file",
      name: "README.md",
      bytes_sent: 0,
      completed: false,
    });
    expect(
      store
        .getPeerTransfers("host-items")?.[0]
        ?.items?.find((item) => item.item_id === "other-file"),
    ).toBeUndefined();
  } finally {
    mock.restore();
  }
});

let trial = 0;

/** A new store, with the native side replaced. Every answer waits until the test settles it. */
async function openStore() {
  const handlers = new Map<string, (event: { payload: unknown }) => void>();
  const calls: Array<{ command: string; args: Record<string, unknown> }> = [];
  // The native side tells whether the answer counted.
  const answers: Array<{ resolve: (counted: boolean) => void; reject: (error: Error) => void }> =
    [];
  mock.module("@tauri-apps/api/event", () => ({
    listen: async (name: string, callback: (event: { payload: unknown }) => void) => {
      handlers.set(name, callback);
      return () => handlers.delete(name);
    },
  }));
  mock.module("@tauri-apps/api/core", () => ({
    invoke: (command: string, args: Record<string, unknown>) => {
      calls.push({ command, args });
      return new Promise<boolean>((resolve, reject) => {
        answers.push({ resolve, reject });
      });
    },
  }));
  const emit = (name: string, payload: unknown) => handlers.get(name)?.({ payload });
  const ask = (transfer_id: string) =>
    emit("transfer:incoming", {
      transfer_id,
      sender_device_id: `peer-${transfer_id}`,
      item_count: 1,
      total_size: 100,
    });
  trial += 1;
  // The query loads a separate store, because the other tests keep their own.
  const isolated = `./transfers?trial=${trial}`;
  const store: typeof import("./transfers") = await import(isolated);
  mock.restore();
  return {
    store,
    emit,
    ask,
    answers,
    calls,
    asking: () => store.incomingRequest.current?.transfer_id,
    waiting: () => store.incomingRequest.queue.map((request) => request.transfer_id),
    status: (id: string) => store.transfers[id]?.status,
  };
}

test("a request accepted on its notification leaves the dialog and the next one follows", async () => {
  const { store, emit, ask, asking, waiting, status } = await openStore();
  for (const id of ["a", "b", "c", "d"]) ask(id);
  emit("transfer:accepted", "a");
  expect(asking()).toBe("b");
  expect(status("a")).toBe("receiving");
  expect(store.transfers.a?.peer_device_id).toBe("peer-a");

  // Only the accepted request leaves the queue.
  emit("transfer:accepted", "c");
  expect(asking()).toBe("b");
  expect(waiting()).toEqual(["d"]);
  expect(status("c")).toBe("receiving");
  expect(status("b")).toBeUndefined();
});

test("an answer in the dialog and one on the notification do not add up", async () => {
  const { store, emit, ask, answers, asking, waiting, status } = await openStore();
  for (const id of ["b", "d"]) ask(id);
  // Rejected here while the notification accepted it: the transfer stays visible.
  const rejecting = store.rejectIncoming();
  emit("transfer:accepted", "b");
  expect(asking()).toBe("b");
  answers.pop()?.resolve(false);
  await rejecting;
  expect(asking()).toBe("d");
  expect(status("b")).toBe("receiving");

  // Accepted here: the event changes nothing that the dialog does not do itself.
  const accepting = store.acceptIncoming();
  ask("e");
  emit("transfer:accepted", "d");
  emit("transfer:progress", {
    transfer_id: "d",
    bytes_sent: 30,
    bytes_total: 100,
    speed_bps: 1,
    percent: 30,
  });
  answers.pop()?.resolve(true);
  await accepting;
  emit("transfer:accepted", "d");
  expect(asking()).toBe("e");
  expect(waiting()).toEqual([]);
  expect(store.transfers.d).toMatchObject({ status: "receiving", percent: 30 });

  // The answer given here failed, but the notification had accepted it.
  const failing = store.acceptIncoming();
  emit("transfer:accepted", "e");
  answers.pop()?.reject(new Error("no storage access"));
  await expect(failing).rejects.toThrow("no storage access");
  expect(asking()).toBeUndefined();
  expect(status("e")).toBe("receiving");
});

test("a request accepted before the dialog could open does not open it", async () => {
  const { emit, ask, asking, status } = await openStore();
  emit("transfer:accepted", "f");
  ask("f");
  expect(asking()).toBeUndefined();
  expect(status("f")).toBe("receiving");
});

for (const [name, event, payload, ending] of [
  ["rejected or expired", "transfer:rejected", "one", undefined],
  ["cancelled", "transfer:cancelled", "one", undefined],
  ["failed", "transfer:receive-error", { transfer_id: "one", error: "disk full" }, "error"],
  ["completed", "transfer:complete", { transfer_id: "one", bytes_received: 100 }, "complete"],
] as const) {
  test(`a ${name} request leaves the dialog and a late acceptance does not bring it back`, async () => {
    const { emit, ask, asking, status } = await openStore();
    ask("one");
    ask("two");
    expect(asking()).toBe("one");
    emit(event, payload);
    expect(asking()).toBe("two");
    expect(status("one")).toBe(ending);
    emit("transfer:accepted", "one");
    expect(asking()).toBe("two");
    expect(status("one")).toBe(ending);
  });
}

type Opened = Awaited<ReturnType<typeof openStore>>;

/** Answers "one" in the dialog too late, with the event of its real end before or after the reply. */
async function answerLate(opened: Opened, accepted: boolean, order: string, end: () => void) {
  const { store, ask, answers, asking, waiting, status } = opened;
  ask("one");
  ask("two");
  const answering = accepted ? store.acceptIncoming() : store.rejectIncoming();
  if (order === "before") end();
  answers.pop()?.resolve(false);
  await answering;
  if (order === "after") {
    // Until the event comes, nothing says that a transfer is running.
    expect(asking()).toBe("two");
    expect(status("one")).toBeUndefined();
    end();
  }
  expect(asking()).toBe("two");
  expect(waiting()).toEqual([]);
  expect(status("two")).toBeUndefined();
}

for (const order of ["before", "after"]) {
  for (const [name, accepted] of [
    ["rejection", false],
    ["second acceptance", true],
  ] as const) {
    test(`a late ${name} shows the accepted transfer, with the event ${order} the reply`, async () => {
      const opened = await openStore();
      const { store, emit, calls } = opened;
      await answerLate(opened, accepted, order, () => emit("transfer:accepted", "one"));
      emit("transfer:progress", {
        transfer_id: "one",
        bytes_sent: 30,
        bytes_total: 100,
        speed_bps: 1,
        percent: 30,
      });
      expect(store.getPeerTransfers("peer-one")).toMatchObject([
        { id: "one", direction: "receive", status: "active", percent: 30 },
      ]);
      expect(store.getPeerTransfers("")).toBeUndefined();

      void store.abortTransfer("one");
      expect(calls.at(-1)).toEqual({ command: "cancel_transfer", args: { transferId: "one" } });
      emit("transfer:cancelled", "one");
      expect(store.getPeerTransfers("peer-one")).toBeUndefined();
    });
  }

  for (const [name, accepted] of [
    ["acceptance", true],
    ["second rejection", false],
  ] as const) {
    test(`a late ${name} shows no transfer, with the rejection ${order} the reply`, async () => {
      const opened = await openStore();
      await answerLate(opened, accepted, order, () => opened.emit("transfer:rejected", "one"));
      // Nothing about an ended request is kept.
      opened.emit("transfer:accepted", "one");
      expect(opened.store.transfers).toEqual({});
    });
  }

  test(`an answer to a cancelled request brings nothing back, with the event ${order} the reply`, async () => {
    for (const accepted of [true, false]) {
      const opened = await openStore();
      await answerLate(opened, accepted, order, () => opened.emit("transfer:cancelled", "one"));
      opened.emit("transfer:accepted", "one");
      expect(opened.store.transfers).toEqual({});
    }
  });
}

test("an answer after the sender left brings nothing back", async () => {
  for (const accepted of [true, false]) {
    const opened = await openStore();
    await answerLate(opened, accepted, "after", () =>
      opened.emit("transfer:receive-error", { transfer_id: "one", error: "gone" }),
    );
    opened.emit("transfer:accepted", "one");
    expect(opened.store.transfers).toEqual({});
  }
});

test("the only answer to a request takes effect as soon as it returns", async () => {
  const { store, ask, answers, asking, status } = await openStore();
  ask("one");
  ask("two");
  const accepting = store.acceptIncoming();
  answers.pop()?.resolve(true);
  await accepting;
  expect(status("one")).toBe("receiving");
  expect(asking()).toBe("two");

  const rejecting = store.rejectIncoming();
  answers.pop()?.resolve(true);
  await rejecting;
  expect(status("two")).toBeUndefined();
  expect(asking()).toBeUndefined();
});

/** Events of the native side with a list of items, and what the card knows about that list. */
async function openStoreWithItems() {
  const { store, emit } = await openStore();
  const incoming = (transfer_id: string, item_count: number) =>
    emit("transfer:incoming", {
      transfer_id,
      sender_device_id: `peer-${transfer_id}`,
      item_count,
      total_size: 30,
    });
  const items = (transfer_id: string, ...list: Array<[string, "File" | "Directory", number]>) =>
    emit("transfer:progress", {
      transfer_id,
      bytes_sent: 0,
      bytes_total: 30,
      speed_bps: 0,
      percent: 0,
      items: list.map(([name, kind, item_count]) => ({
        item_id: name,
        name,
        kind,
        size_bytes: 10,
        item_count,
      })),
    });
  const partial = (id: string) => store.getPeerTransfers(`peer-${id}`)?.[0]?.itemsPartial;
  return { store, emit, incoming, items, partial };
}

test("a receiver knows whether its list of items is whole", async () => {
  const { store, emit, incoming, items, partial } = await openStoreWithItems();
  // Without a list in the header, each item comes when its first byte does.
  incoming("one-by-one", 3);
  emit("transfer:accepted", "one-by-one");
  expect(partial("one-by-one")).toBe(false);
  items("one-by-one", ["a", "File", 1]);
  expect(partial("one-by-one")).toBe(true);
  items("one-by-one", ["b", "File", 1]);
  expect(partial("one-by-one")).toBe(true);
  // The same item again, with the name that it got on the disk.
  items("one-by-one", ["b", "File", 1]);
  expect(partial("one-by-one")).toBe(true);
  items("one-by-one", ["c", "File", 1]);
  expect(partial("one-by-one")).toBe(false);

  // The failure and the end can come before the answer returns, or before the rest of the list.
  incoming("failed", 3);
  items("failed", ["a", "File", 1]);
  emit("transfer:receive-error", { transfer_id: "failed", error: "connection lost" });
  expect(partial("failed")).toBe(true);
  incoming("late", 2);
  emit("transfer:complete", { transfer_id: "late", items_received: 2, bytes_received: 30 });
  items("late", ["a", "File", 1]);
  expect(partial("late")).toBe(true);
  items("late", ["b", "File", 1]);
  expect(partial("late")).toBe(false);

  // Progress without a known request has no total to compare with.
  items("unknown", ["a", "File", 1]);
  expect(store.getPeerTransfers("")?.find(({ id }) => id === "unknown")?.itemsPartial).toBe(true);
});

test("a folder stands for everything in it when the list is compared with the request", async () => {
  const { emit, incoming, items, partial } = await openStoreWithItems();
  incoming("whole", 5);
  emit("transfer:accepted", "whole");
  items("whole", ["a", "File", 1], ["photos", "Directory", 4]);
  expect(partial("whole")).toBe(false);
});

test("a sender has the whole list from the start", async () => {
  const { emit, items, partial } = await openStoreWithItems();
  emit("transfer:send-started", { transfer_id: "send", peer_device_id: "peer-send" });
  items("send", ["a", "File", 1], ["photos", "Directory", 4]);
  expect(partial("send")).toBe(false);
});
