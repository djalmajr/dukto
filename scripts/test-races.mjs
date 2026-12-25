import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const races = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "tests", "races");
const { pins } = JSON.parse(readFileSync(path.join(races, "tear.pins.json"), "utf8"));
const runs = process.argv[2] ?? "200";
const PARALLEL_REPLAYS = 4;

function tear(file, ...args) {
  return new Promise((resolve) => {
    const child = spawn(
      "bunx",
      ["tear", "test", path.join(races, file), "--conditions", "browser", ...args],
      { shell: process.platform === "win32" },
    );
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", (error) => resolve({ ok: false, output: String(error) }));
    child.on("close", (code) => resolve({ ok: code === 0, output }));
  });
}

let failed = false;
let part = performance.now();
function report(name) {
  console.log(`${name}: ${((performance.now() - part) / 1000).toFixed(1)} s\n`);
  part = performance.now();
}

for (let start = 0; start < pins.length; start += PARALLEL_REPLAYS) {
  const batch = pins.slice(start, start + PARALLEL_REPLAYS);
  const replays = await Promise.all(batch.map((pin) => tear(pin.file, "--replay", pin.token)));
  for (const [index, { ok, output }] of replays.entries()) {
    console.log(`${ok ? "PASS" : "FAIL"} replay ${batch[index].id}`);
    if (!ok) {
      failed = true;
      // A stale token no longer protects anything, so it fails too. See tests/races/README.md.
      console.log(output);
    }
  }
}
report("replays");
for (const file of new Set(pins.map((pin) => pin.file))) {
  const { ok, output } = await tear(file, "--runs", runs);
  console.log(output.replaceAll(/ {3}witness: .*/g, ""));
  if (!ok) failed = true;
  report(file);
}
process.exit(failed ? 1 : 0);
