import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const races = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "tests", "races");
const { pins } = JSON.parse(readFileSync(path.join(races, "tear.pins.json"), "utf8"));
const runs = process.argv[2] ?? "200";

function tear(file, ...args) {
	const result = spawnSync(
		"bunx",
		["tear", "test", path.join(races, file), "--conditions", "browser", ...args],
		{ encoding: "utf8", shell: process.platform === "win32" },
	);
	return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

let failed = false;
for (const { file, id, token } of pins) {
	const { ok, output } = tear(file, "--replay", token);
	console.log(`${ok ? "PASS" : "FAIL"} replay ${id}`);
	if (!ok) {
		failed = true;
		// A stale token no longer protects anything, so it fails too. See tests/races/README.md.
		console.log(output);
	}
}
for (const file of new Set(pins.map((pin) => pin.file))) {
	const { ok, output } = tear(file, "--runs", runs);
	console.log(output.replaceAll(/ {3}witness: .*/g, ""));
	if (!ok) failed = true;
}
process.exit(failed ? 1 : 0);
