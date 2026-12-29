import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { FileMetadataInfo } from "~/helpers/tauri";

type Store = typeof import("~/routes/-stores/transfers");

/** What the native side is doing with one outgoing transfer. */
type Phase = "started" | "accepted" | "complete" | "failed" | "cancelled";

interface NativeTransfer {
  id: string;
  selection: string;
  peer: string;
  phase: Phase;
  /** Whether the invoke call that started this transfer has returned its id. */
  replied: boolean;
}

interface PendingCall {
  id: string;
  selection: string;
  peer: string;
  transfer?: NativeTransfer;
  resolve: (transferId: string) => void;
  reject: (reason: string) => void;
}

export type Action =
  | { op: "send"; peer: string }
  | { op: "start"; call: string }
  | { op: "refuse"; call: string }
  | { op: "reply"; call: string }
  | { op: "accept" | "progress" | "complete" | "fail"; transfer: string }
  | { op: "retry" | "dismiss" | "cancel"; transfer: string };

export interface Snapshot {
  calls: { id: string; selection: string; started: boolean }[];
  native: NativeTransfer[];
  rows: { id: string; peer: string; status: string; retryable: boolean }[];
  staged: string[];
  /** Rows the user dismissed and the store agreed to remove. */
  dismissed: string[];
  /** Failed transfers whose offered retry did nothing. */
  ignoredRetries: string[];
  /** Selections released while a transfer still needed them. */
  releasedInUse: string[];
  /** Selections sent after they had been released. */
  sentReleased: string[];
}

const PEERS = ["peer-a", "peer-b"];
let trial = 0;

const isActive = (transfer: NativeTransfer) =>
  transfer.phase === "started" || transfer.phase === "accepted";

/**
 * The real transfer store and the real Tauri client, with the Rust side replaced at the IPC
 * boundary. The replacement follows `send_to_peer` and `cancel_transfer`: files are released after
 * a completed or cancelled send and kept after a failed one, and a cancelled transfer emits
 * nothing else.
 */
export class TransfersApp {
  private readonly calls: PendingCall[] = [];
  private readonly native: NativeTransfer[] = [];
  private readonly staged = new Set<string>();
  private readonly dismissed = new Set<string>();
  private readonly ignoredRetries = new Set<string>();
  private readonly retrying = new Set<string>();
  private readonly releasedInUse = new Set<string>();
  private readonly sentReleased = new Set<string>();
  private selections = 0;
  private callCount = 0;

  private constructor(private readonly store: Store) {}

  static async open(): Promise<TransfersApp> {
    Object.assign(globalThis, { window: globalThis });
    mockIPC((command, args) => app.invoke(command, args as Record<string, unknown>), {
      shouldMockEvents: true,
    });
    trial += 1;
    // The query loads a separate store for each trial.
    const isolatedStore = `~/routes/-stores/transfers?trial=${trial}`;
    const app = new TransfersApp(await import(isolatedStore));
    return app;
  }

  close() {
    clearMocks();
  }

  async act(action: Action): Promise<void> {
    // A round can offer the same native step twice, but the native side only takes it once.
    if (!this.isPossible(action)) return;
    switch (action.op) {
      case "send":
        this.send(action.peer);
        return;
      case "start": {
        const call = this.call(action.call);
        const transfer: NativeTransfer = {
          id: `transfer-${this.native.length + 1}`,
          selection: call.selection,
          peer: call.peer,
          phase: "started",
          replied: false,
        };
        if (!this.staged.has(call.selection)) this.sentReleased.add(call.selection);
        call.transfer = transfer;
        this.native.push(transfer);
        await emit("transfer:send-started", {
          transfer_id: transfer.id,
          peer_device_id: transfer.peer,
        });
        return;
      }
      case "refuse": {
        const call = this.takeCall(action.call);
        call.reject("Peer has no usable IPv4 address");
        return;
      }
      case "reply": {
        const call = this.takeCall(action.call);
        if (call.transfer) {
          call.transfer.replied = true;
          call.resolve(call.transfer.id);
        }
        return;
      }
      case "accept":
        this.transfer(action.transfer).phase = "accepted";
        await emit("transfer:send-accepted", { transfer_id: action.transfer });
        return;
      case "progress":
        await emit("transfer:progress", {
          transfer_id: action.transfer,
          bytes_sent: 1,
          bytes_total: 2,
          speed_bps: 1,
          percent: 50,
        });
        return;
      case "complete": {
        const transfer = this.transfer(action.transfer);
        transfer.phase = "complete";
        this.staged.delete(transfer.selection);
        await emit("transfer:send-complete", { transfer_id: transfer.id, bytes_sent: 2 });
        return;
      }
      case "fail":
        this.transfer(action.transfer).phase = "failed";
        await emit("transfer:send-error", {
          transfer_id: action.transfer,
          error: "connection lost",
        });
        return;
      case "retry": {
        const { peer, selection } = this.transfer(action.transfer);
        const offered =
          this.rows().some((row) => row.id === action.transfer && row.retryable) &&
          !this.retrying.has(selection);
        const requested = this.callCount;
        const retry = this.store.retrySendTransfer(action.transfer, (paths) =>
          this.requestSend(paths, peer),
        );
        if (this.callCount > requested) {
          this.retrying.add(selection);
          retry.catch(() => {}).finally(() => this.retrying.delete(selection));
        } else if (offered) this.ignoredRetries.add(action.transfer);
        return;
      }
      case "dismiss":
        this.store.dismissPeerTransfer(action.transfer);
        if (!this.rows().some((row) => row.id === action.transfer)) {
          this.dismissed.add(action.transfer);
        }
        return;
      case "cancel":
        await this.store.abortTransfer(action.transfer);
        return;
    }
  }

  private isPossible(action: Action): boolean {
    switch (action.op) {
      case "start":
      case "refuse":
        return this.calls.some((call) => call.id === action.call && !call.transfer);
      case "reply":
        return this.calls.some((call) => call.id === action.call && call.transfer);
      case "accept":
        return this.transfer(action.transfer).phase === "started";
      case "progress":
      case "complete":
        return this.transfer(action.transfer).phase === "accepted";
      case "fail":
        return isActive(this.transfer(action.transfer));
      default:
        return true;
    }
  }

  snapshot(): Snapshot {
    return {
      calls: this.calls.map(({ id, selection, transfer }) => ({
        id,
        selection,
        started: Boolean(transfer),
      })),
      native: this.native.map((transfer) => ({ ...transfer })),
      rows: this.rows(),
      staged: [...this.staged],
      dismissed: [...this.dismissed],
      ignoredRetries: [...this.ignoredRetries],
      releasedInUse: [...this.releasedInUse],
      sentReleased: [...this.sentReleased],
    };
  }

  /** The same steps as `handleSend` in the home route. */
  private send(peer: string) {
    this.selections += 1;
    const selection = `/staged/selection-${this.selections}`;
    this.staged.add(selection);
    const files: FileMetadataInfo[] = [
      { is_dir: false, name: `file-${this.selections}`, path: selection, size: 2 },
    ];
    this.requestSend([selection], peer)
      .then((id) => this.store.startSendTransfer(id, 2, peer, undefined, files))
      // The home route keeps the selection open after a refused send. The user then discards it.
      .catch(() => this.staged.delete(selection));
  }

  private requestSend(paths: string[], peer: string): Promise<string> {
    this.callCount += 1;
    const id = `call-${this.callCount}`;
    return new Promise((resolve, reject) => {
      this.calls.push({ id, selection: paths[0], peer, resolve, reject });
    });
  }

  private async invoke(command: string, args: Record<string, unknown>) {
    if (command === "release_selected_files") {
      for (const selection of args.paths as string[]) {
        const inUse =
          this.calls.some((call) => call.selection === selection && !call.transfer) ||
          this.native.some((transfer) => transfer.selection === selection && isActive(transfer));
        if (inUse) this.releasedInUse.add(selection);
        this.staged.delete(selection);
      }
      return;
    }
    if (command === "cancel_transfer") {
      const transfer = this.transfer(args.transferId as string);
      if (!isActive(transfer)) throw new Error(`Transfer ${transfer.id} is not active`);
      transfer.phase = "cancelled";
      this.staged.delete(transfer.selection);
      await emit("transfer:cancelled", transfer.id);
      return;
    }
    throw new Error(`Unexpected command ${command}`);
  }

  private rows(): Snapshot["rows"] {
    return PEERS.flatMap((peer) =>
      (this.store.getPeerTransfers(peer) ?? []).map((row) => ({
        id: row.id,
        peer,
        status: row.status,
        retryable: Boolean(row.retryable),
      })),
    );
  }

  private call(id: string): PendingCall {
    const call = this.calls.find((candidate) => candidate.id === id);
    if (!call) throw new Error(`Unknown call ${id}`);
    return call;
  }

  private takeCall(id: string): PendingCall {
    const call = this.call(id);
    this.calls.splice(this.calls.indexOf(call), 1);
    return call;
  }

  private transfer(id: string): NativeTransfer {
    const transfer = this.native.find((candidate) => candidate.id === id);
    if (!transfer) throw new Error(`Unknown transfer ${id}`);
    return transfer;
  }
}
