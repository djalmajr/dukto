import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

type Store = typeof import("~/routes/-stores/transfers");

/** What the native side is doing with one incoming transfer. */
type Phase =
	| "waiting"
	| "receiving"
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
}

interface Answer {
	id: string;
	request: string;
	accepted: boolean;
	/** Whether the native side has handled the answer. The reply may still be on its way. */
	handled: boolean;
	state: "sent" | "replied" | "failed";
	resolve: () => void;
	reject: (reason: string) => void;
}

export type Action =
	| { op: "arrive"; peer: string }
	| { op: "accept" | "reject" }
	| { op: "handle" | "reply" | "break"; answer: string }
	| { op: "expire" | "withdraw" | "refuse"; request: string }
	| { op: "progress" | "complete" | "fail"; request: string }
	| { op: "cancel" | "dismiss"; request: string };

export interface Snapshot {
	native: NativeRequest[];
	answers: { id: string; request: string; handled: boolean; state: Answer["state"] }[];
	/** The request on the screen first, and then the ones behind it. */
	shown: string[];
	/** Requests that wait while no request is on the screen. */
	hidden: string[];
	rows: { id: string; peer: string; status: string }[];
	dismissed: string[];
	/** Answers that went to a request other than the one on the screen. */
	misdirected: string[];
}

const PEERS = ["peer-a", "peer-b"];
let trial = 0;

/**
 * The real transfer store and the real Tauri client, with the Rust side replaced at the IPC
 * boundary. The replacement follows `handle_authenticated_incoming`, `respond` and
 * `cancel_transfer`: an answer to a request that already ended does nothing, a refusal and the time
 * limit emit `transfer:rejected`, and a cancelled transfer emits nothing else.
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
				if (request.phase === "waiting") {
					request.phase = answer.accepted ? "receiving" : "refusing";
				}
				return;
			}
			case "reply": {
				const answer = this.answers.find((candidate) => candidate.id === action.answer);
				if (!answer || answer.state !== "sent" || !answer.handled) return;
				answer.state = "replied";
				answer.resolve();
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
			case "refuse":
				if (!this.advance(action.request, "refusing", "refused")) return;
				await emit("transfer:rejected", action.request);
				return;
			case "withdraw":
				if (!this.advance(action.request, "waiting", "withdrawn")) return;
				await emit("transfer:receive-error", {
					transfer_id: action.request,
					error: "Transfer cancelled by the remote peer",
				});
				return;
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
			answers: this.answers.map(({ id, request, handled, state }) => ({
				id,
				request,
				handled,
				state,
			})),
			shown: current ? [current.transfer_id, ...waiting] : [],
			hidden: current ? [] : waiting,
			rows: PEERS.flatMap((peer) =>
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
		void (accepted ? this.store.acceptIncoming() : this.store.rejectIncoming()).catch(() => {});
		for (const answer of this.answers.slice(sent)) {
			if (answer.request !== shown) this.misdirected.add(answer.request);
		}
	}

	private async invoke(command: string, args: Record<string, unknown>) {
		if (command === "respond_transfer") {
			return new Promise<void>((resolve, reject) => {
				this.answers.push({
					id: `answer-${this.answers.length + 1}`,
					request: args.transferId as string,
					accepted: args.accepted as boolean,
					handled: false,
					state: "sent",
					resolve,
					reject,
				});
			});
		}
		if (command === "cancel_transfer") {
			const id = args.transferId as string;
			if (!this.advance(id, "receiving", "cancelled")) {
				throw new Error(`Transfer ${id} is not active`);
			}
			await emit("transfer:cancelled", id);
			return;
		}
		// The store releases the files of failed sends. A receive has none.
		throw new Error(`Unexpected command ${command}`);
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
