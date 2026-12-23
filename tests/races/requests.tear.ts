import { assert, type Choice, choice, expect, host, test } from "@anomaly/tear/mbt";
import { type Action, RequestsApp, type Snapshot } from "./requests-host";

const MAX_REQUESTS = 4;

const app = host<RequestsApp, Action, null, Snapshot>({
	open: () => RequestsApp.open(),
	act: async (requests, action) => {
		await requests.act(action);
		return null;
	},
	observe: async (requests) => requests.snapshot(),
	close: (requests) => requests.close(),
});

/** The row that the user must see after each end. A request without an accepted answer has none. */
const FINAL_STATUS: Record<string, string | undefined> = {
	complete: "complete",
	failed: "error",
	withdrawn: "error",
	refused: undefined,
	expired: undefined,
	cancelled: undefined,
};

export default test<Action, Record<string, never>, { app: typeof app }>({
	id: "incoming requests are answered once and leave the screen when they end",
	maxSteps: 24,
	concurrency: 2,
	hosts: { app },
	state: () => ({}),
	cover: {
		"two requests wait": 30,
		"answer failed": 10,
		"ended before the reply": 10,
		"expired during an answer": 5,
		"withdrawn behind another request": 5,
		cancelled: 5,
	},
	choices(w): Choice<Action>[] {
		const { answers, dismissed, native, rows, shown } = w.snapshots.app;
		const choices: Choice<Action>[] = [];
		if (native.length < MAX_REQUESTS) {
			const peer = native.length % 2 ? "peer-b" : "peer-a";
			choices.push(choice<Action>({ op: "arrive", peer }, 4));
		}
		if (shown.length > 0) {
			choices.push(choice<Action>({ op: "accept" }, 3));
			choices.push(choice<Action>({ op: "reject" }, 2));
		}
		for (const { handled, id, state } of answers) {
			if (state !== "sent") continue;
			if (handled) choices.push(choice<Action>({ op: "reply", answer: id }, 2));
			else {
				choices.push(choice<Action>({ op: "handle", answer: id }, 4));
				choices.push(choice<Action>({ op: "break", answer: id }));
			}
		}
		for (const { id, phase } of native) {
			if (phase === "waiting") {
				choices.push(choice<Action>({ op: "expire", request: id }));
				choices.push(choice<Action>({ op: "withdraw", request: id }));
			}
			if (phase === "refusing") choices.push(choice<Action>({ op: "refuse", request: id }, 2));
			if (phase === "receiving") {
				choices.push(choice<Action>({ op: "progress", request: id }));
				choices.push(choice<Action>({ op: "complete", request: id }, 2));
				choices.push(choice<Action>({ op: "fail", request: id }));
			}
		}
		for (const { id, status } of rows) {
			if (status === "active") choices.push(choice<Action>({ op: "cancel", request: id }, 2));
			else if (!dismissed.includes(id))
				choices.push(choice<Action>({ op: "dismiss", request: id }));
		}
		return choices;
	},
	act(w, action) {
		w.hosts.app.send(action);
	},
	check(w) {
		const { answers, dismissed, hidden, misdirected, native, rows, shown } = w.snapshots.app;
		expect(misdirected, "an answer goes to the request on the screen").toEqual([]);
		expect(hidden, "a waiting request takes the free screen").toEqual([]);
		const arrival = native.map((request) => request.id);
		expect(shown, "requests are shown once, in order of arrival").toEqual(
			arrival.filter((id) => shown.includes(id)),
		);

		for (const { id, peer, phase } of native) {
			const given = answers.filter((answer) => answer.request === id && answer.state !== "failed");
			assert(given.length <= 1, "a request is answered once", `${id} has ${given.length} answers`);
			const replying = given.some((answer) => answer.state === "sent");
			const ended = phase in FINAL_STATUS;

			// Until the reply arrives, the interface cannot know whether the answer worked.
			if (phase === "waiting" && !given.some((answer) => answer.state === "replied")) {
				assert(shown.includes(id), "a waiting request is not lost", `${id} is not shown`);
			}
			assert(
				!shown.includes(id) || (!ended && (phase === "waiting" || replying)),
				"a request leaves the screen when it ends",
				`${id} is ${phase} and still shown`,
			);

			const row = rows.find((candidate) => candidate.id === id);
			if (row) expect(row.peer, "a transfer stays with its sender").toEqual(peer);
			if (dismissed.includes(id)) {
				assert(!row, "a dismissed transfer stays gone", id);
			} else if (ended) {
				expect(row?.status, "the row matches the end").toEqual(FINAL_STATUS[phase]);
			} else if (phase === "receiving" && !replying) {
				expect(row?.status, "an accepted transfer is shown").toEqual("active");
			} else if (phase !== "receiving") {
				assert(!row, "a transfer needs an accepted answer", `${id} is ${phase} and has a row`);
			}

			if (ended && replying) w.collect("ended before the reply");
			if (phase === "expired" && given.length > 0) w.collect("expired during an answer");
			if (
				phase === "withdrawn" &&
				shown.some((other) => arrival.indexOf(other) < arrival.indexOf(id))
			)
				w.collect("withdrawn behind another request");
			if (phase === "cancelled") w.collect("cancelled");
		}
		if (shown.length > 1) w.collect("two requests wait");
		if (answers.some((answer) => answer.state === "failed")) w.collect("answer failed");
	},
});
