import { For } from "solid-js";
import { render } from "solid-js/web";
import { changeLanguage } from "../../src/helpers/i18n";
import {
  followTransfers,
  toggleBox,
  toggleCard,
} from "../../src/routes/-components/peers/card-state";
import PeerCard, {
  type TransferItemSlot,
  type TransferSlot,
} from "../../src/routes/-components/peers/peer-card";
import "../../src/styles/index.css";

// Open /tests/ui/transfer-boxes.html with the Vite development server, to compare every state of the
// device card with DESIGN.md. Add ?lang=pt, &theme=dark, or &touch to the address.
const query = new URLSearchParams(location.search);
changeLanguage(query.get("lang") ?? "en");
document.documentElement.dataset.kbTheme = query.get("theme") ?? "light";
if (query.has("touch")) document.documentElement.setAttribute("data-touch", "");

const MB = 1024 * 1024;
const item = (name: string, sent: number, total = 2.4, more: Partial<TransferItemSlot> = {}) => ({
  item_id: name,
  name,
  kind: "File" as const,
  size_bytes: total * MB,
  item_count: 1,
  bytes_sent: sent * MB,
  bytes_total: total * MB,
  completed: sent === total,
  ...more,
});
const slot = (id: string, more: Partial<TransferSlot>): TransferSlot => ({
  id,
  direction: "receive",
  status: "active",
  percent: 0,
  bytesSent: 0,
  bytesTotal: 4.8 * MB,
  ...more,
});
const receiving = (id: string) =>
  slot(id, {
    percent: 53,
    bytesSent: 3.84 * MB,
    bytesTotal: 7.2 * MB,
    speed: "41.2 MB/s",
    items: [item("beach.jpg", 2.4), item("sunset.jpg", 1.44), item("harbor.jpg", 0)],
  });
const sending = (id: string) =>
  slot(id, {
    direction: "send",
    percent: 25,
    bytesSent: 12 * MB,
    bytesTotal: 48 * MB,
    speed: "18.6 MB/s",
    items: [item("report.pdf", 12, 48)],
  });
const received = (id: string) =>
  slot(id, {
    status: "complete",
    percent: 100,
    bytesSent: 4.8 * MB,
    items: [item("beach.jpg", 2.4), item("sunset.jpg", 2.4)],
  });
const sent = (id: string) =>
  slot(id, {
    direction: "send",
    status: "complete",
    percent: 100,
    bytesSent: 48 * MB,
    bytesTotal: 48 * MB,
    items: [item("report.pdf", 48, 48)],
  });
const failed = (id: string) =>
  slot(id, {
    direction: "send",
    status: "error",
    percent: 50,
    errorMsg: "connection refused",
    retryable: true,
    items: [item("beach.jpg", 2.4), item("sunset.jpg", 0.3)],
  });
const waiting = (id: string) => slot(id, { direction: "send", status: "waiting_approval" });

interface Case {
  title: string;
  slots: TransferSlot[];
  /** The boxes that the person collapsed. */
  closed?: string[];
  collapsed?: boolean;
}

// The last slot is the newest one, which is on top.
const cases: Case[] = [
  { title: "Receiving", slots: [receiving("1")] },
  { title: "Sending", slots: [sending("1")] },
  { title: "Received", slots: [received("1")] },
  { title: "Failed", slots: [failed("1")] },
  { title: "Waiting for confirmation", slots: [waiting("1")] },
  { title: "No answer", slots: [{ ...receiving("1"), silent: true }] },
  {
    title: "Refused, without a list of items",
    slots: [
      slot("1", {
        direction: "send",
        status: "error",
        errorMsg: "transfer rejected",
        itemNames: ["report.pdf"],
        retryable: true,
      }),
    ],
  },
  {
    title: "Failed after the last item",
    slots: [{ ...sent("1"), status: "error", errorMsg: "connection lost", retryable: true }],
  },
  { title: "List not whole", slots: [{ ...receiving("1"), itemsPartial: true }] },
  {
    title: "Folder, long name, and many items",
    slots: [
      slot("1", {
        percent: 10,
        bytesSent: 2.4 * MB,
        bytesTotal: 48 * MB,
        items: [
          item("Holiday pictures from the whole family, summer and winter", 2.4, 2.4, {
            kind: "Directory",
          }),
          ...Array.from({ length: 14 }, (_, i) => item(`picture-${i + 1}.jpg`, 0)),
        ],
      }),
    ],
  },
  { title: "Two at the same time", slots: [sending("1"), receiving("2")] },
  {
    title: "One running, two finished",
    slots: [sent("1"), received("2"), receiving("3")],
    closed: ["1", "2"],
  },
  { title: "All finished", slots: [received("1"), sent("2"), received("3")], closed: ["1", "2"] },
  {
    title: "Every state, collapsed",
    slots: [received("1"), failed("2"), receiving("3"), waiting("4")],
    closed: ["1", "2", "3", "4"],
  },
  { title: "Card: receiving", slots: [receiving("1")], collapsed: true },
  { title: "Card: sending", slots: [sending("1")], collapsed: true },
  { title: "Card: both", slots: [receiving("1"), sending("2")], collapsed: true },
  { title: "Card: waiting", slots: [waiting("1")], collapsed: true },
  { title: "Card: received", slots: [received("1")], collapsed: true },
  { title: "Card: finished", slots: [received("1"), sent("2"), received("3")], collapsed: true },
  { title: "Card: failed", slots: [failed("1")], collapsed: true },
  { title: "Card: failed and running", slots: [failed("1"), sending("2")], collapsed: true },
];

for (const { title, slots, closed = [], collapsed } of cases) {
  for (const { id, status } of slots) if (closed.includes(id)) toggleBox(title, { id, status });
  followTransfers(title, slots);
  if (collapsed) toggleCard(title);
}

function Gallery() {
  return (
    <main class="space-y-5 bg-background p-4">
      <For each={cases}>
        {({ title, slots }) => (
          <section data-case={title}>
            <h2 class="mb-1 text-xs text-muted-foreground">{title}</h2>
            <PeerCard
              peer={{
                device_id: title,
                display_name: "MacBook Pro",
                hostname: "macbook-pro",
                platform: "macos",
              }}
              transfers={slots}
              onAddFiles={() => {}}
              onAbortTransfer={() => {}}
              onDismissTransfer={() => {}}
              onRetryTransfer={() => {}}
              onOpenFolder={() => Promise.reject(new Error("no folder"))}
            />
          </section>
        )}
      </For>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");
render(() => <Gallery />, root);
