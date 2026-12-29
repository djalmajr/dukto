import { describe, expect, test } from "bun:test";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import type { FileMetadataInfo } from "~/helpers/tauri";
import { createHostSelection } from "./host-selection";

const file = (path: string): FileMetadataInfo => ({
  path,
  name: path.split("/").pop() ?? path,
  size: 1,
  is_dir: false,
});

describe("host-bound selection", () => {
  test("adding, removing and canceling one recipient never changes the other", async () => {
    const selection = createHostSelection(async (paths) => paths.map(file));
    await selection.add("mac", ["/a.txt"]);
    await selection.add("windows", ["/b.txt"]);
    await selection.add("mac", ["/a.txt", "/c.txt"]);
    expect(selection.files("mac").map((f) => f.path)).toEqual(["/a.txt", "/c.txt"]);
    expect(selection.files("windows").map((f) => f.path)).toEqual(["/b.txt"]);
    selection.remove("mac", "/a.txt");
    selection.cancel("mac");
    expect(selection.files("mac")).toEqual([]);
    expect(selection.files("windows").map((f) => f.path)).toEqual(["/b.txt"]);
  });

  test("out-of-order picker results keep the initiating recipient", async () => {
    let finish: (files: FileMetadataInfo[]) => void = () => {};
    const selection = createHostSelection((paths) =>
      paths[0] === "/slow"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(paths.map(file)),
    );
    const pending = selection.add("mac", ["/slow"]);
    await selection.add("windows", ["/fast"]);
    finish([file("/slow")]);
    await pending;
    expect(selection.files("mac").map((f) => f.path)).toEqual(["/slow"]);
    expect(selection.files("windows").map((f) => f.path)).toEqual(["/fast"]);
  });

  test("canceled or disconnected host cannot regain stale picker results after returning", async () => {
    const selection = createHostSelection(async (paths) => paths.map(file));
    const oldRevision = selection.revision("mac");
    await selection.add("windows", ["/keep"]);
    selection.retainAvailable(["windows"]);
    await selection.add("mac", ["/stale"], oldRevision);
    expect(selection.files("mac")).toEqual([]);
    await selection.add("mac", ["/fresh"]);
    const canceledRevision = selection.revision("mac");
    selection.cancel("mac");
    await selection.add("mac", ["/also-stale"], canceledRevision);
    expect(selection.files("mac")).toEqual([]);
    expect(selection.files("windows").map((f) => f.path)).toEqual(["/keep"]);
  });

  test("removed selections are returned so native resources can be released", async () => {
    const selection = createHostSelection(async (paths) => paths.map(file));
    await selection.add("mac", ["/one", "/two"]);
    await selection.add("windows", ["/three"]);

    expect(selection.remove("mac", "/one").map((item) => item.path)).toEqual(["/one"]);
    expect(selection.cancel("mac").map((item) => item.path)).toEqual(["/two"]);
    expect(selection.retainAvailable([]).map((item) => item.path)).toEqual(["/three"]);
  });
});

const HOSTS = ["mac", "windows"];

// Phones copy every picked file to a new path, so each pick here gets paths that were never used.
propTest(
  "in any order of picks, removals, sends and departures, a file is selected once or released once",
  property(
    gen.array(
      gen.record({
        op: gen.constantFrom("drop", "pick", "finish", "remove", "cancel", "send", "leave"),
        host: gen.constantFrom(...HOSTS),
        index: gen.int({ min: 0, max: 2 }),
      }),
      { minLength: 1, maxLength: 16 },
    ),
    async (steps, cx) => {
      const resolvers = new Map<string, (files: FileMetadataInfo[]) => void>();
      const selection = createHostSelection(
        (paths) => new Promise((resolve) => resolvers.set(paths[0], resolve)),
      );
      const picked: string[] = [];
      const ended: string[] = [];
      const pending: { host: string; paths: string[]; finish: () => Promise<void> }[] = [];
      // Files of picks that were still open when the user canceled, sent, or lost the device.
      const late = new Set<string>();
      const release = (files: FileMetadataInfo[]) => ended.push(...files.map((f) => f.path));

      const check = () => {
        const selected = HOSTS.flatMap((host) => selection.files(host).map((f) => f.path));
        const waiting = pending.flatMap((pick) => pick.paths);
        expect([...selected, ...waiting, ...ended].sort()).toEqual([...picked].sort());
        expect(selected.filter((path) => late.has(path))).toEqual([]);
      };

      for (const { host, index, op } of steps) {
        if (op === "cancel" || op === "send" || op === "leave") {
          const open = pending.filter((pick) => pick.host === host);
          for (const path of open.flatMap((pick) => pick.paths)) late.add(path);
          if (open.length > 0) cx.collect("ended during a pick");
        }
        if (op === "drop" || op === "pick") {
          const paths = Array.from({ length: index + 1 }, (_, i) => `/${picked.length + i}`);
          picked.push(...paths);
          // The home route reads the revision before it waits for the picker or the file details.
          const revision = selection.revision(host);
          if (op === "drop") {
            const added = selection.add(host, paths, revision).then(release);
            const finish = async () => {
              resolvers.get(paths[0])?.(paths.map(file));
              await added;
            };
            pending.push({ host, paths, finish });
          } else {
            const finish = async () => {
              release(selection.addResolved(host, paths.map(file), revision));
            };
            pending.push({ host, paths, finish });
          }
        } else if (op === "finish") {
          const [pick] = pending.splice(index % Math.max(pending.length, 1), 1);
          await pick?.finish();
        } else if (op === "remove") {
          const target = selection.files(host)[index];
          if (target) release(selection.remove(host, target.path));
        } else if (op === "leave") {
          release(selection.retainAvailable(HOSTS.filter((other) => other !== host)));
        } else {
          // A sent file leaves the selection too, and then it belongs to the transfer.
          release(selection.cancel(host));
        }
        check();
      }
      while (pending.length > 0) await pending.pop()?.finish();
      check();
    },
  ).cover("ended during a pick", 20),
);

propTest(
  "a path picked again is listed once for each recipient",
  property(
    gen.array(gen.tuple(gen.constantFrom(...HOSTS), gen.constantFrom("/a", "/b", "/c")), {
      minLength: 1,
      maxLength: 8,
    }),
    async (picks) => {
      const selection = createHostSelection(async (paths) => paths.map(file));
      for (const [host, path] of picks) await selection.add(host, [path]);
      for (const host of HOSTS) {
        const expected = new Set(picks.filter(([to]) => to === host).map(([, path]) => path));
        expect(selection.files(host).map((f) => f.path)).toEqual([...expected]);
      }
    },
  ),
);
