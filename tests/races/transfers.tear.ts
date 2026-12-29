import { assert, type Choice, choice, expect, host, test } from "@anomaly/tear/mbt";
import { type Action, type Snapshot, TransfersApp } from "./transfers-host";

const MAX_SENDS = 2;
const MAX_TRANSFERS = 5;

const app = host<TransfersApp, Action, null, Snapshot>({
  open: () => TransfersApp.open(),
  act: async (transfers, action) => {
    await transfers.act(action);
    return null;
  },
  observe: async (transfers) => transfers.snapshot(),
  close: (transfers) => transfers.close(),
});

/** What the interface must show for each native phase. */
const EXPECTED_STATUS: Record<string, string[]> = {
  started: ["waiting_approval", "active"],
  accepted: ["active"],
  complete: ["complete"],
  failed: ["error"],
  cancelled: [],
};

export default test<Action, { sends: number }, { app: typeof app }>({
  id: "outgoing transfers keep their files and rows consistent",
  maxSteps: 24,
  concurrency: 2,
  hosts: { app },
  state: () => ({ sends: 0 }),
  cover: {
    "retry in flight": 20,
    "retried transfer failed": 5,
    "failed before reply": 10,
    "dismissed a failed send": 10,
    cancelled: 10,
  },
  choices(w): Choice<Action>[] {
    const { calls, native, rows } = w.snapshots.app;
    const choices: Choice<Action>[] = [];
    if (w.state.sends < MAX_SENDS) {
      choices.push(choice<Action>({ op: "send", peer: w.state.sends ? "peer-b" : "peer-a" }, 2));
    }
    for (const call of calls) {
      if (call.started) choices.push(choice<Action>({ op: "reply", call: call.id }, 2));
      else {
        if (native.length < MAX_TRANSFERS) {
          choices.push(choice<Action>({ op: "start", call: call.id }, 4));
        }
        choices.push(choice<Action>({ op: "refuse", call: call.id }));
      }
    }
    for (const { id, phase } of native) {
      if (phase === "started") choices.push(choice<Action>({ op: "accept", transfer: id }));
      if (phase === "accepted") {
        choices.push(choice<Action>({ op: "progress", transfer: id }));
        choices.push(choice<Action>({ op: "complete", transfer: id }));
      }
      if (phase === "started" || phase === "accepted") {
        choices.push(choice<Action>({ op: "fail", transfer: id }, 3));
      }
    }
    for (const row of rows) {
      if (row.status === "waiting_approval" || row.status === "active") {
        choices.push(choice<Action>({ op: "cancel", transfer: row.id }));
      } else {
        choices.push(choice<Action>({ op: "dismiss", transfer: row.id }));
      }
      if (row.retryable) choices.push(choice<Action>({ op: "retry", transfer: row.id }, 4));
    }
    return choices;
  },
  act(w, action) {
    if (action.op === "send") w.state.sends += 1;
    w.hosts.app.send(action);
  },
  check(w) {
    const { calls, dismissed, ignoredRetries, native, releasedInUse, rows, sentReleased, staged } =
      w.snapshots.app;
    expect(releasedInUse, "files in use are never released").toEqual([]);
    expect(ignoredRetries, "an offered retry starts a send").toEqual([]);
    expect(sentReleased, "released files are never sent").toEqual([]);

    const selections = new Set([...native, ...calls].map((entry) => entry.selection));
    for (const selection of selections) {
      const requests = calls.filter((call) => call.selection === selection && !call.started);
      const active = native.filter(
        (transfer) =>
          transfer.selection === selection &&
          (transfer.phase === "started" || transfer.phase === "accepted"),
      );
      assert(
        requests.length + active.length <= 1,
        "one send at a time per selection",
        `${selection} has ${requests.length} requests and ${active.length} active transfers`,
      );
      const pending = calls.some((call) => call.selection === selection);
      const shown = rows.some((row) =>
        native.some((transfer) => transfer.id === row.id && transfer.selection === selection),
      );
      assert(
        !staged.includes(selection) || pending || active.length > 0 || shown,
        "files without a visible transfer are released",
        `${selection} is still staged`,
      );
    }

    for (const row of rows) {
      const transfer = native.find((candidate) => candidate.id === row.id);
      assert(!dismissed.includes(row.id), "dismissed transfers stay gone", row.id);
      assert(
        transfer && EXPECTED_STATUS[transfer.phase].includes(row.status),
        "rows match the native transfer",
        `${row.id} is ${transfer?.phase} but shows ${row.status}`,
      );
      expect(row.peer, "rows stay with their peer").toEqual(transfer?.peer);
      // While a retry waits for its reply, the store ignores the old row and then removes it.
      const retrying = calls.some((call) => call.selection === transfer?.selection);
      if (row.retryable && !retrying) {
        assert(
          transfer && staged.includes(transfer.selection),
          "a retryable send still has its files",
          row.id,
        );
      }
      assert(
        transfer?.phase !== "failed" || !transfer.replied || row.retryable,
        "a failed send can be retried",
        row.id,
      );
    }

    for (const transfer of native) {
      const superseded = native.some(
        (other) => other !== transfer && other.selection === transfer.selection && other.replied,
      );
      assert(
        transfer.phase === "cancelled" ||
          dismissed.includes(transfer.id) ||
          superseded ||
          rows.some((row) => row.id === transfer.id),
        "transfers do not disappear",
        `${transfer.id} is ${transfer.phase}`,
      );
    }

    const failed = native.filter((transfer) => transfer.phase === "failed");
    if (failed.some((transfer) => calls.some((call) => call.selection === transfer.selection))) {
      w.collect("retry in flight");
    }
    if (new Set(failed.map((transfer) => transfer.selection)).size < failed.length) {
      w.collect("retried transfer failed");
    }
    if (failed.some((transfer) => !transfer.replied)) w.collect("failed before reply");
    if (failed.some((transfer) => dismissed.includes(transfer.id))) {
      w.collect("dismissed a failed send");
    }
    if (native.some((transfer) => transfer.phase === "cancelled")) w.collect("cancelled");
  },
});
