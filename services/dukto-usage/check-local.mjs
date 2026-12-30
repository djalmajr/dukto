import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const serviceDir = fileURLToPath(new URL(".", import.meta.url));
const config = join(serviceDir, "wrangler.jsonc");
const VALID_BODY = {
  list: 1,
  version: "0.4.0",
  system: "macos",
  first_of_month: true,
  found_device: true,
  transfers: { completed: 3, canceled: 1, failed: { connection_lost: 1 } },
  routes: { local: 3, direct: 1, relay: 0 },
};

function fail(message) {
  throw new Error(`check-local: ${message}`);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function runWrangler(args, stateDir) {
  const result = spawnSync(
    "bunx",
    ["wrangler@4.45.0", ...args, "--persist-to", stateDir, "--config", config],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (/wrangler login|please log in|not authenticated/i.test(output)) {
    fail("Wrangler asked for a login; this check must not need an account");
  }
  if (result.status !== 0) {
    process.stdout.write(output);
    fail(`wrangler ${args.join(" ")} exited with ${result.status}`);
  }
  return output;
}

function readRows(stateDir) {
  const output = runWrangler(
    [
      "d1",
      "execute",
      "dukto-usage",
      "--local",
      "--command",
      "SELECT day, name, value, count FROM usage ORDER BY name, value",
      "--json",
    ],
    stateDir,
  );
  const start = output.indexOf("[");
  if (start === -1) fail(`d1 execute gave no JSON:\n${output}`);
  return JSON.parse(output.slice(start))[0].results;
}

function utcDay(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

async function main() {
  const port = await freePort();
  const stateDir = mkdtempSync(join(tmpdir(), "dukto-usage-check-"));
  let child = null;
  try {
    console.log(`check-local: state ${stateDir}, port ${port}`);
    runWrangler(["d1", "migrations", "apply", "dukto-usage", "--local"], stateDir);
    console.log("check-local: migration applied");

    child = spawn(
      "bunx",
      [
        "wrangler@4.45.0",
        "dev",
        "--local",
        "--test-scheduled",
        "--port",
        String(port),
        "--persist-to",
        stateDir,
        "--config",
        config,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    const onData = (chunk) => {
      output += chunk.toString();
      if (/wrangler login|please log in|not authenticated/i.test(output)) {
        fail("Wrangler asked for a login; this check must not need an account");
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const deadline = Date.now() + 60_000;
    while (!output.includes(`Ready on http://localhost:${port}`)) {
      if (Date.now() > deadline) {
        process.stdout.write(output);
        fail("wrangler dev did not become ready in 60 seconds");
      }
      if (child.exitCode !== null) {
        process.stdout.write(output);
        fail(`wrangler dev exited with ${child.exitCode}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    console.log("check-local: dev server ready");

    const base = `http://127.0.0.1:${port}`;
    const post = async (body, headers = {}) =>
      fetch(`${base}/v1/daily`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body,
      });

    const valid = await post(JSON.stringify(VALID_BODY));
    assert(valid.status === 204, `valid report gave ${valid.status}`);
    assert((await valid.text()) === "", "valid report gave a body");

    const invalid = await post(JSON.stringify({ ...VALID_BODY, system: "beos" }));
    assert(invalid.status === 400, `invalid report gave ${invalid.status}`);

    const tooLarge = await post("x".repeat(3000));
    assert(tooLarge.status === 413, `oversized report gave ${tooLarge.status}`);

    const day = utcDay(new Date());
    const rows = readRows(stateDir);
    const expected = [
      { day, name: "day_use", value: "all", count: 1 },
      { day, name: "failure", value: "connection_lost", count: 1 },
      { day, name: "found_device", value: "yes", count: 1 },
      { day, name: "month_use", value: "all", count: 1 },
      { day, name: "route", value: "direct", count: 1 },
      { day, name: "route", value: "local", count: 3 },
      { day, name: "system", value: "macos", count: 1 },
      { day, name: "transfers", value: "canceled", count: 1 },
      { day, name: "transfers", value: "completed", count: 3 },
      { day, name: "version", value: "0.4.0", count: 1 },
    ];
    assert(
      JSON.stringify(rows) === JSON.stringify(expected),
      `rows read back differ:\n  got ${JSON.stringify(rows)}\n  want ${JSON.stringify(expected)}`,
    );
    console.log(
      "check-local: valid report, invalid report, oversized report and rows read back OK",
    );

    runWrangler(
      [
        "d1",
        "execute",
        "dukto-usage",
        "--local",
        "--command",
        "INSERT INTO usage (day, name, value, count) VALUES ('2000-01-01', 'day_use', 'all', 1)",
      ],
      stateDir,
    );
    const scheduled = await fetch(`${base}/__scheduled?cron=${encodeURIComponent("0 0 * * *")}`);
    assert(scheduled.status === 200, `scheduled task gave ${scheduled.status}`);
    const afterPurge = readRows(stateDir);
    assert(
      !afterPurge.some((row) => row.day === "2000-01-01"),
      "scheduled task did not delete the old row",
    );
    assert(afterPurge.length === expected.length, "scheduled task removed current rows");
    console.log("check-local: scheduled purge OK");

    let saw429 = false;
    let successes = 0;
    for (let i = 0; i < 15 && !saw429; i += 1) {
      const response = await post(JSON.stringify({ ...VALID_BODY, first_of_month: false }));
      if (response.status === 204) successes += 1;
      else if (response.status === 429) saw429 = true;
      else fail(`rate-limit probe gave ${response.status}`);
    }
    assert(saw429, "rate limit never returned 429");
    // Up to 3, because the 60 seconds can start again in the middle of the check.
    assert(successes <= 3, `unexpected successes: ${successes}`);
    console.log("check-local: rate limit OK");
    console.log("check-local: PASS");
  } finally {
    if (child !== null && child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    if (stateDir.startsWith(tmpdir())) {
      rmSync(stateDir, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
