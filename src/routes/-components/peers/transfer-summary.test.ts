import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import type { TransferItemSlot, TransferSlot } from "./peer-card";

mock.module("@tauri-apps/api/core", () => ({ invoke: async () => undefined }));
const { changeLanguage } = await import("~/helpers/i18n");
const { cardSummary, itemPercent, transferNames, transferTitle } = await import(
  "./transfer-summary"
);

const item = (name: string, more: Partial<TransferItemSlot> = {}): TransferItemSlot => ({
  item_id: name,
  name,
  kind: "File",
  size_bytes: 100,
  item_count: 1,
  bytes_sent: 0,
  bytes_total: 100,
  completed: false,
  ...more,
});
const done = (name: string) => item(name, { bytes_sent: 100, completed: true });
const slot = (more: Partial<TransferSlot> = {}): TransferSlot => ({
  id: "one",
  direction: "receive",
  status: "active",
  percent: 0,
  bytesSent: 0,
  bytesTotal: 100,
  ...more,
});

beforeEach(() => changeLanguage("en"));
afterAll(() => mock.restore());

test("the title counts the files of each state and direction", () => {
  const three = [item("a"), item("b"), item("c")];
  const two = [done("a"), done("b")];
  const titles = [
    slot({ items: three }),
    slot({ direction: "send", items: [item("a")] }),
    slot({ status: "complete", items: two }),
    slot({ direction: "send", status: "complete", items: [done("a")] }),
    slot({ status: "error", items: [done("a"), item("b")] }),
    slot({ direction: "send", status: "error", items: [done("a"), item("b")] }),
  ];
  expect(titles.map(transferTitle)).toEqual([
    "↓ Receiving 3 files",
    "↑ Sending 1 file",
    "↓ 2 files received",
    "↑ 1 file sent",
    "↓ 1 of 2 files received",
    "↑ 1 of 2 files sent",
  ]);
  changeLanguage("pt");
  expect(titles.map(transferTitle)).toEqual([
    "↓ Recebendo 3 arquivos",
    "↑ Enviando 1 arquivo",
    "↓ 2 arquivos recebidos",
    "↑ 1 arquivo enviado",
    "↓ 1 de 2 arquivos recebidos",
    "↑ 1 de 2 arquivos enviados",
  ]);
  changeLanguage("es");
  expect(titles.map(transferTitle)).toEqual([
    "↓ Recibiendo 3 archivos",
    "↑ Enviando 1 archivo",
    "↓ 2 archivos recibidos",
    "↑ 1 archivo enviado",
    "↓ 1 de 2 archivos recibidos",
    "↑ 1 de 2 archivos enviados",
  ]);
});

test("a transfer with a folder counts items instead of files", () => {
  const items = [item("a"), done("photos")];
  items[1].kind = "Directory";
  expect(transferTitle(slot({ items }))).toBe("↓ Receiving 2 items");
  expect(transferTitle(slot({ status: "complete", items }))).toBe("↓ 2 items received");
  expect(transferTitle(slot({ direction: "send", status: "error", items }))).toBe(
    "↑ 1 of 2 items sent",
  );
  changeLanguage("pt");
  expect(transferTitle(slot({ items }))).toBe("↓ Recebendo 2 itens");
});

test("the title keeps the plain text without a count to give", () => {
  const items = [item("a"), item("b")];
  expect(transferTitle(slot())).toBe("↓ Receiving...");
  expect(transferTitle(slot({ status: "complete" }))).toBe("↓ Received");
  expect(transferTitle(slot({ direction: "send", status: "complete", items: [] }))).toBe("↑ Sent");
  // Nothing arrived, so "0 of 2" would say less than the failure.
  expect(transferTitle(slot({ status: "error", items }))).toBe("↓ Failed");
  expect(transferTitle(slot({ status: "waiting_approval", items }))).toBe(
    "↓ Waiting for confirmation...",
  );
  expect(transferTitle(slot({ silent: true, items }))).toBe("↓ No answer from the other device...");
  // The signal of an ended transfer says nothing any more.
  expect(transferTitle(slot({ status: "complete", silent: true, items: [done("a")] }))).toBe(
    "↓ 1 file received",
  );
});

test("a list that is not whole gives no count", () => {
  const items = [done("a"), item("b")];
  const partial = { items, itemsPartial: true };
  expect(transferTitle(slot(partial))).toBe("↓ Receiving...");
  expect(transferTitle(slot({ ...partial, status: "error" }))).toBe("↓ Failed");
  expect(transferTitle(slot({ ...partial, status: "complete" }))).toBe("↓ Received");
  expect(cardSummary([slot(partial)])?.text).toBe("↓ Receiving...");
  expect(transferTitle(slot({ items, itemsPartial: false }))).toBe("↓ Receiving 2 files");
});

test("a failure after the last item says that it failed, in both directions", () => {
  const items = [done("a"), done("b")];
  const failure = { status: "error", items } as const;
  const both = () => [
    transferTitle(slot({ ...failure, direction: "send" })),
    transferTitle(slot(failure)),
  ];
  expect(both()).toEqual(["↑ Failed", "↓ Failed"]);
  expect(cardSummary([slot(failure)])?.text).toBe("1 transfer failed");
  changeLanguage("pt");
  expect(both()).toEqual(["↑ Falhou", "↓ Falhou"]);
  changeLanguage("es");
  expect(both()).toEqual(["↑ Fallido", "↓ Fallido"]);
});

test("an item reaches 100% only with its end, and an empty one starts at 0", () => {
  expect(itemPercent(item("a", { bytes_sent: 60 }))).toBe(60);
  expect(itemPercent(item("a", { bytes_sent: 999, bytes_total: 1000 }))).toBe(99);
  expect(itemPercent(item("empty", { bytes_total: 0 }))).toBe(0);
  expect(itemPercent(item("empty", { bytes_total: 0, completed: true }))).toBe(100);
});

test("every transfer of a card has its own name", () => {
  const names = transferNames([
    slot({ id: "a", status: "complete", items: [done("beach.jpg")] }),
    slot({ id: "b", status: "complete", items: [done("sunset.jpg")] }),
    slot({ id: "c", status: "complete", items: [done("beach.jpg")] }),
    slot({ id: "d", direction: "send", status: "waiting_approval", itemNames: ["notes.txt"] }),
  ]);
  expect([...names]).toEqual([
    ["a", "1 file received, beach.jpg"],
    ["b", "1 file received, sunset.jpg"],
    ["c", "1 file received, beach.jpg (2)"],
    ["d", "Waiting for confirmation..., notes.txt"],
  ]);
});

const running = slot({ bytesSent: 53, items: [item("a"), item("b"), item("c")] });
const sending = slot({
  direction: "send",
  bytesSent: 25,
  bytesTotal: 300,
  items: [item("a")],
});
const received = slot({ status: "complete", bytesSent: 100, items: [done("a"), done("b")] });
const failed = slot({ status: "error", bytesSent: 90 });
const waiting = slot({ direction: "send", status: "waiting_approval" });

test("a collapsed card says how far its transfers are", () => {
  expect(cardSummary([running, received])).toEqual({
    text: "↓ Receiving 3 files",
    tone: "running",
    percent: 53,
    bar: { direction: "receive", percent: 53, waiting: false },
  });
  // The sum of the bytes, 78 of 400, and not the average of 53% and 8%.
  expect(cardSummary([running, sending, received])).toEqual({
    text: "2 transfers in progress",
    tone: "running",
    percent: 19,
    bar: { direction: "both", percent: 19, waiting: false },
  });
  expect(cardSummary([sending])?.bar?.direction).toBe("send");
  expect(cardSummary([waiting])).toEqual({
    text: "↑ Waiting for confirmation...",
    tone: "running",
    bar: { direction: "send", percent: 0, waiting: true },
  });
  expect(cardSummary([{ ...running, silent: true }])).toMatchObject({
    text: "↓ No answer from the other device...",
  });
});

test("a collapsed card gives a failure first, and the bar of what still runs", () => {
  expect(cardSummary([running, failed, received])).toEqual({
    text: "1 transfer failed",
    tone: "error",
    bar: { direction: "receive", percent: 53, waiting: false },
  });
  expect(cardSummary([failed, failed])).toEqual({ text: "2 transfers failed", tone: "error" });
  changeLanguage("pt");
  expect(cardSummary([failed])?.text).toBe("1 transferência falhou");
  expect(cardSummary([running, sending])?.text).toBe("2 transferências em andamento");
});

test("a collapsed card says what finished, without a bar", () => {
  expect(cardSummary([])).toBeUndefined();
  expect(cardSummary([received])).toEqual({ text: "↓ 2 files received", tone: "success" });
  expect(cardSummary([received, received, received])).toEqual({
    text: "3 transfers finished",
    tone: "success",
  });
  changeLanguage("pt");
  expect(cardSummary([received, received, received])?.text).toBe("3 transferências concluídas");
});
