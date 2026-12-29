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

/** The row that the user must see after each end. A request that nobody accepted has none. */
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
    "answered on both": 50,
    "accepted there, rejected here": 15,
    "rejected there, accepted here": 15,
    "accepted event before the reply": 10,
    "reply before the accepted event": 10,
    "late reply before the accepted event": 8,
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
      choices.push(choice<Action>({ op: "reject" }, 3));
    }
    for (const { handled, id, state } of answers) {
      if (state !== "sent") continue;
      if (handled) choices.push(choice<Action>({ op: "reply", answer: id }, 3));
      else {
        choices.push(choice<Action>({ op: "handle", answer: id }, 4));
        choices.push(choice<Action>({ op: "break", answer: id }));
      }
    }
    for (const { id, phase } of native) {
      const undecided = phase === "waiting";
      const answering = answers.some(({ request, state }) => request === id && state === "sent");
      if (undecided || phase === "accepting" || phase === "refusing") {
        // The runs aim at answers that cross: a tap while the screen waits for its own reply.
        const weight = answering ? 4 : 1;
        choices.push(choice<Action>({ op: "accept on notification", request: id }, weight));
        choices.push(choice<Action>({ op: "reject on notification", request: id }, weight));
        choices.push(choice<Action>({ op: "withdraw", request: id }));
      }
      if (undecided) choices.push(choice<Action>({ op: "expire", request: id }));
      if (phase === "accepting")
        choices.push(choice<Action>({ op: "start", request: id }, answering ? 1 : 3));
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

    for (const { id, leftBefore, notified, peer, phase } of native) {
      const given = answers.filter((answer) => answer.request === id && answer.state !== "failed");
      assert(
        given.length <= 1,
        "a request is answered once on the screen",
        `${id} has ${given.length} answers`,
      );
      const [answer] = given;
      const replying = answer?.state === "sent";
      const replied = answer?.state === "replied";
      const ended = phase in FINAL_STATUS;
      const decided = phase === "accepting" || phase === "refusing";

      if (phase === "waiting") {
        assert(shown.includes(id), "a waiting request is not lost", `${id} is not shown`);
      }
      // An answer given elsewhere is known when its event arrives, and one given here when it
      // returns. The dialog keeps its request until its own answer returns.
      assert(
        !shown.includes(id) ||
          phase === "waiting" ||
          (decided && !replied) ||
          (phase === "receiving" && replying),
        "a request leaves the screen when it is answered or ends",
        `${id} is ${phase} and still shown`,
      );

      const found = rows.filter((candidate) => candidate.id === id);
      assert(found.length <= 1, "a transfer is on one card", `${id} is on ${found.length} cards`);
      const [row] = found;
      if (row) expect(row.peer, "a transfer stays with its sender").toEqual(peer);
      if (dismissed.includes(id)) {
        assert(!row, "a dismissed transfer stays gone", id);
      } else if (phase === "withdrawn" && leftBefore === "unknown") {
        assert(
          !row || row.status === "error",
          "the row matches the end",
          `${id} is ${row?.status}`,
        );
      } else if (phase === "withdrawn" && leftBefore === "yes") {
        assert(!row, "a request that left the screen does not return", `${id} has a row`);
      } else if (ended) {
        expect(row?.status, "the row matches the end").toEqual(FINAL_STATUS[phase]);
      } else if (phase === "receiving") {
        expect(row?.status, "an accepted transfer is shown").toEqual("active");
      } else if (phase === "accepting" && replied && answer.counted) {
        expect(row?.status, "an answer that counted takes effect at once").toEqual("active");
      } else {
        assert(!row, "a transfer needs an acceptance that counted", `${id} is ${phase}`);
      }

      if (notified && answer) {
        w.collect("answered on both");
        if (notified === "accept" && !answer.accepted) w.collect("accepted there, rejected here");
        if (notified === "reject" && answer.accepted) w.collect("rejected there, accepted here");
      }
      if (phase === "receiving" && replying) w.collect("accepted event before the reply");
      if (phase === "accepting" && replied) {
        w.collect("reply before the accepted event");
        if (!answer.counted) w.collect("late reply before the accepted event");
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
