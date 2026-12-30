import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function readJson(path: string): Record<string, unknown> {
  const text = readFileSync(join(root, path), "utf8").replace(/^\s*\/\/.*$/gm, "");
  return JSON.parse(text) as Record<string, unknown>;
}

function listSources(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSources(path));
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
      files.push(path);
    }
  }
  return files;
}

describe("wrangler.jsonc", () => {
  const config = readJson("wrangler.jsonc");

  test("publishes only on the custom domain, never workers.dev", () => {
    expect(config.workers_dev).toBeFalse();
    expect(config.preview_urls).toBeFalse();
    expect(config.routes).toEqual([{ pattern: "usage.dukto.app", custom_domain: true }]);
  });

  test("observability is off, including logs, invocation logs and traces", () => {
    const observability = config.observability as Record<string, unknown>;
    expect(observability.enabled).toBeFalse();
    const logs = observability.logs as Record<string, unknown>;
    expect(logs.enabled).toBeFalse();
    expect(logs.invocation_logs).toBeFalse();
    const traces = observability.traces as Record<string, unknown>;
    expect(traces.enabled).toBeFalse();
    expect(config.send_metrics).toBeFalse();
  });

  test("the database id is a placeholder so a mistaken deploy fails", () => {
    const databases = config.d1_databases as Array<Record<string, unknown>>;
    expect(databases).toHaveLength(1);
    expect(databases[0].binding).toBe("DB");
    expect(databases[0].database_id).toBe("00000000-0000-0000-0000-000000000000");
  });

  test("one address alone cannot use the rows that the free plan allows in a day", () => {
    const ratelimits = config.ratelimits as Array<Record<string, unknown>>;
    expect(ratelimits).toHaveLength(1);
    expect(ratelimits[0].name).toBe("RATE_LIMITER");
    const { limit, period } = ratelimits[0].simple as { limit: number; period: number };
    // version, system, day_use, month_use, found_device, 2 transfers, 9 failures, and 3 routes.
    const rowsOfLargestReport = 19;
    expect(((limit * 86400) / period) * rowsOfLargestReport).toBeLessThanOrEqual(100_000);
    expect(limit).toBeGreaterThan(0);
  });

  test("a daily cron triggers the purge", () => {
    const triggers = config.triggers as Record<string, unknown>;
    expect(triggers.crons).toEqual(["0 0 * * *"]);
  });
});

describe("source", () => {
  test("no source file calls console", () => {
    for (const file of listSources(join(root, "src"))) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/\bconsole\s*\./);
    }
  });

  test("the Worker sources never read data back", () => {
    for (const file of listSources(join(root, "src"))) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/\.all\(/);
      expect(source).not.toMatch(/SELECT\s+day, name/i);
    }
  });
});
