import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

type Store = typeof import("~/routes/-stores/transfers");

/** What the native side is doing with one incoming transfer. */
type Phase =
  | "waiting"
  /** An answer counted, and `transfer:accepted` is on its way. */
  | "accepting"
  | "receiving"
  /** An answer counted, and `transfer:rejected` is on its way. */
  | "refusing"
  | "complete"
  | "failed"
  | "withdrawn"
  | "refused"
  | "expired"
  | "cancelled";

interface NativeRequest {
  id: string;
  peer: string;
  phase: Phase;
  /** The first answer given on the notification, whether it counted or not. */
  notified?: "accept" | "reject";
  /**
   * For a request withdrawn by its sender: whether an answer had already taken it off the screen
   * without a transfer. While that answer is still being processed, both outcomes are right.
   */
  leftBefore?: "yes" | "no" | "unknown";
}

interface Answer {
  id: string;
  request: string;
  accepted: boolean;
  /** Whether the native side has handled the answer. The reply may still be on its way. */
  handled: boolean;
  /** What the native side replies: whether this answer was the one that counted. */
  counted: boolean;
  state: "sent" | "replied" | "failed";
  /** Whether the interface has finished with the reply. */
  settled: boolean;
  resolve: (counted: boolean) => void;
  reject: (reason: string) => void;
}

export type Action =
  | { op: "arrive"; peer: string }
  | { op: "accept" | "reject" }
  | { op: "handle" | "reply" | "break"; answer: string }
  | { op: "accept on notification" | "reject on notification"; request: string }
  | { op: "expire" | "withdraw" | "start" | "refuse"; request: string }
  | { op: "progress" | "complete" | "fail"; request: string }
  | { op: "cancel" | "dismiss"; request: string };

export interface Snapshot {
  native: NativeRequest[];
  answers: Pick<Answer, "id" | "request" | "accepted" | "handled" | "counted" | "state">[];
  /** The request on the screen first, and then the ones behind it. */
  shown: string[];
  /** Requests that wait while no request is on the screen. */
  hidden: string[];
  /** The transfers on every card. A transfer without a sender has an empty `peer`. */
  rows: { id: string; peer: string; status: string }[];
  dismissed: string[];
  /** Answers that went to a request other than the one on the screen. */
  misdirected: string[];
}

const CARDS = ["peer-a", "peer-b", ""];
let trial = 0;

/**
 * The real transfer store and the real Tauri client, with the Rust side replaced at the IPC
 * boundary. The replacement follows `handle_authenticated_incoming`, `TransferServer::respond`,
 * `respond_transfer` and `cancel_transfer`: only the first answer counts, wherever it was given, and
 * `respond_transfer` returns whether it did. An acceptance emits `transfer:accepted` before anything
 * else about the transfer, a refusal and the time limit emit `transfer:rejected`, and a cancelled
 * transfer emits nothing else. The event and the reply travel separately, in any order.
 */
export class RequestsApp {
  private readonly native: NativeRequest[] = [];
  private readonly answers: Answer[] = [];
  private readonly dismissed = new Set<string>();
  private readonly misdirected = new Set<string>();

  private constructor(private readonly store: Store) {}

  static async open(): Promise<RequestsApp> {
    Object.assign(globalThis, { window: globalThis });
    mockIPC((command, args) => app.invoke(command, args as Record<string, unknown>), {
      shouldMockEvents: true,
    });
    trial += 1;
    // The query loads a separate store for each trial.
    const isolatedStore = `~/routes/-stores/transfers?requests=${trial}`;
    const app = new RequestsApp(await import(isolatedStore));
    return app;
  }

  close() {
    clearMocks();
  }

  async act(action: Action): Promise<void> {
    switch (action.op) {
      case "arrive": {
        const id = `request-${this.native.length + 1}`;
        this.native.push({ id, peer: action.peer, phase: "waiting" });
        await emit("transfer:incoming", {
          transfer_id: id,
          sender_device_id: action.peer,
          sender: null,
          item_count: 1,
          total_size: 2,
        });
        return;
      }
      case "accept":
      case "reject":
        this.answer(action.op === "accept");
        return;
      case "handle": {
        const answer = this.answers.find((candidate) => candidate.id === action.answer);
        if (!answer || answer.state !== "sent" || answer.handled) return;
        answer.handled = true;
        const request = this.request(answer.request);
        answer.counted = this.decide(request, answer.accepted);
        return;
      }
      case "reply": {
        const answer = this.answers.find((candidate) => candidate.id === action.answer);
        if (!answer || answer.state !== "sent" || !answer.handled) return;
        answer.state = "replied";
        answer.resolve(answer.counted);
        return;
      }
      // Android answers from its notification, without the interface.
      case "accept on notification":
      case "reject on notification": {
        const request = this.request(action.request);
        const accepted = action.op === "accept on notification";
        request.notified ??= accepted ? "accept" : "reject";
        this.decide(request, accepted);
        return;
      }
      // Android refuses an accept without storage access, and the request keeps waiting.
      case "break": {
        const answer = this.answers.find((candidate) => candidate.id === action.answer);
        if (!answer || answer.state !== "sent" || answer.handled) return;
        answer.state = "failed";
        answer.reject("Storage access was not granted");
        return;
      }
      case "expire":
        if (!this.advance(action.request, "waiting", "expired")) return;
        await emit("transfer:rejected", action.request);
        return;
      case "start":
        if (!this.advance(action.request, "accepting", "receiving")) return;
        await emit("transfer:accepted", action.request);
        return;
      case "refuse":
        if (!this.advance(action.request, "refusing", "refused")) return;
        await emit("transfer:rejected", action.request);
        return;
      // The sender can also leave after an answer, before its event.
      case "withdraw": {
        const request = this.request(action.request);
        if (!["waiting", "accepting", "refusing"].includes(request.phase)) return;
        request.phase = "withdrawn";
        request.leftBefore = this.leftScreen(request.id);
        await emit("transfer:receive-error", {
          transfer_id: action.request,
          error: "Transfer cancelled by the remote peer",
        });
        return;
      }
      case "progress":
        if (this.request(action.request).phase !== "receiving") return;
        await emit("transfer:progress", {
          transfer_id: action.request,
          bytes_sent: 1,
          bytes_total: 2,
          speed_bps: 1,
          percent: 50,
        });
        return;
      case "complete":
        if (!this.advance(action.request, "receiving", "complete")) return;
        await emit("transfer:complete", {
          transfer_id: action.request,
          items_received: 1,
          bytes_received: 2,
        });
        return;
      case "fail":
        if (!this.advance(action.request, "receiving", "failed")) return;
        await emit("transfer:receive-error", {
          transfer_id: action.request,
          error: "connection lost",
        });
        return;
      case "cancel":
        await this.store.abortTransfer(action.request);
        return;
      case "dismiss":
        this.store.dismissPeerTransfer(action.request);
        this.dismissed.add(action.request);
        return;
    }
  }

  snapshot(): Snapshot {
    const { current, queue } = this.store.incomingRequest;
    const waiting = queue.map((request) => request.transfer_id);
    return {
      native: this.native.map((request) => ({ ...request })),
      answers: this.answers.map(({ id, request, accepted, handled, counted, state }) => ({
        id,
        request,
        accepted,
        handled,
        counted,
        state,
      })),
      shown: current ? [current.transfer_id, ...waiting] : [],
      hidden: current ? [] : waiting,
      rows: CARDS.flatMap((peer) =>
        (this.store.getPeerTransfers(peer) ?? []).map(({ id, status }) => ({ id, peer, status })),
      ),
      dismissed: [...this.dismissed],
      misdirected: [...this.misdirected],
    };
  }

  /** The user answers the request on the screen. */
  private answer(accepted: boolean) {
    const shown = this.store.incomingRequest.current?.transfer_id;
    const sent = this.answers.length;
    // The dialog shows a failed answer as a message, so the store must reject.
    const answering = accepted ? this.store.acceptIncoming() : this.store.rejectIncoming();
    const given = this.answers.slice(sent);
    void answering
      .catch(() => {})
      .then(() => {
        for (const answer of given) answer.settled = true;
      });
    for (const answer of given) {
      if (answer.request !== shown) this.misdirected.add(answer.request);
    }
  }

  private async invoke(command: string, args: Record<string, unknown>) {
    if (command === "respond_transfer") {
      return new Promise<boolean>((resolve, reject) => {
        this.answers.push({
          id: `answer-${this.answers.length + 1}`,
          request: args.transferId as string,
          accepted: args.accepted as boolean,
          handled: false,
          counted: false,
          state: "sent",
          settled: false,
          resolve,
          reject,
        });
      });
    }
    if (command === "cancel_transfer") {
      const id = args.transferId as string;
      // The transfer can be on its card before `transfer:accepted` arrives.
      if (
        !this.advance(id, "receiving", "cancelled") &&
        !this.advance(id, "accepting", "cancelled")
      ) {
        throw new Error(`Transfer ${id} is not active`);
      }
      await emit("transfer:cancelled", id);
      return;
    }
    // The store releases the files of failed sends. A receive has none.
    throw new Error(`Unexpected command ${command}`);
  }

  /** Takes the first answer and tells whether this was the one. */
  private decide(request: NativeRequest, accepted: boolean): boolean {
    return this.advance(request.id, "waiting", accepted ? "accepting" : "refusing");
  }

  private leftScreen(id: string): NativeRequest["leftBefore"] {
    const answer = this.answers.find(
      (candidate) => candidate.request === id && candidate.state === "replied",
    );
    if (!answer || (answer.counted && answer.accepted)) return "no";
    return answer.settled ? "yes" : "unknown";
  }

  /** A round can offer the same step twice, but the native side only takes it once. */
  private advance(id: string, from: Phase, to: Phase): boolean {
    const request = this.request(id);
    if (request.phase !== from) return false;
    request.phase = to;
    return true;
  }

  private request(id: string): NativeRequest {
    const request = this.native.find((candidate) => candidate.id === id);
    if (!request) throw new Error(`Unknown request ${id}`);
    return request;
  }
}
