import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { handleRequest, handleScheduled } from "../src/handler.ts";
import type { D1Database, WorkerEnv } from "../src/types.ts";
import { SqliteDatabase } from "./sqlite.ts";

const MIGRATION = readFileSync(
  fileURLToPath(new URL("../migrations/0001_create_usage.sql", import.meta.url)),
  "utf8",
);
const NOW = new Date("2026-12-29T12:00:00Z");

const VALID_BODY = {
  list: 1,
  version: "0.4.0",
  system: "macos",
  first_of_month: true,
  found_device: true,
  transfers: { completed: 3, canceled: 1, failed: { connection_lost: 1 } },
  routes: { local: 3, direct: 1, relay: 0 },
};

function makeEnv(): { env: WorkerEnv; db: SqliteDatabase; keys: string[] } {
  const db = SqliteDatabase.inMemory();
  const counts = new Map<string, number>();
  const keys: string[] = [];
  const env: WorkerEnv = {
    DB: db,
    RATE_LIMITER: {
      async limit({ key }) {
        keys.push(key);
        const count = (counts.get(key) ?? 0) + 1;
        counts.set(key, count);
        return { success: count <= 10 };
      },
    },
  };
  return { env, db, keys };
}

async function setup(): Promise<{ env: WorkerEnv; db: SqliteDatabase; keys: string[] }> {
  const made = makeEnv();
  await made.db.prepare(MIGRATION).run();
  return made;
}

interface Row {
  day: string;
  name: string;
  value: string;
  count: number;
}

async function readAll(db: D1Database): Promise<Row[]> {
  const { results } = await db
    .prepare("SELECT day, name, value, count FROM usage ORDER BY name, value")
    .all<Row>();
  return results;
}

function request(init: RequestInit = {}, body: unknown = VALID_BODY): Request {
  const method = init.method ?? "POST";
  const headers = new Headers(init.headers);
  if (body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const options: RequestInit = { ...init, method, headers };
  if (method !== "GET" && method !== "HEAD") {
    options.body =
      body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  }
  return new Request("https://usage.dukto.app/v1/daily", options);
}

describe("routing and methods", () => {
  test("a valid report gives 204 with no body and writes its rows", async () => {
    const { env, db } = await setup();
    const response = await handleRequest(request(), env, NOW);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(await readAll(db)).toEqual([
      { day: "2026-12-29", name: "day_use", value: "all", count: 1 },
      { day: "2026-12-29", name: "failure", value: "connection_lost", count: 1 },
      { day: "2026-12-29", name: "found_device", value: "yes", count: 1 },
      { day: "2026-12-29", name: "month_use", value: "all", count: 1 },
      { day: "2026-12-29", name: "route", value: "direct", count: 1 },
      { day: "2026-12-29", name: "route", value: "local", count: 3 },
      { day: "2026-12-29", name: "system", value: "macos", count: 1 },
      { day: "2026-12-29", name: "transfers", value: "canceled", count: 1 },
      { day: "2026-12-29", name: "transfers", value: "completed", count: 3 },
      { day: "2026-12-29", name: "version", value: "0.4.0", count: 1 },
    ]);
    db.close();
  });

  test("every field of a report changes what is written", async () => {
    const written = async (body: unknown) => {
      const { env, db } = await setup();
      expect((await handleRequest(request({}, body), env, NOW)).status).toBe(204);
      const rows = JSON.stringify(await readAll(db));
      db.close();
      return rows;
    };
    const { transfers, routes } = VALID_BODY;
    const changes = [
      { version: "0.4.1" },
      ...["windows", "linux", "android", "ios"].map((system) => ({ system })),
      { first_of_month: false },
      { found_device: false },
      { transfers: { ...transfers, completed: 4 } },
      { transfers: { ...transfers, canceled: 2 } },
      { transfers: { ...transfers, failed: { timeout: 1 } } },
      { routes: { ...routes, local: 4 } },
      { routes: { ...routes, direct: 2 } },
      { routes: { ...routes, relay: 1 } },
    ];
    const results = [await written(VALID_BODY)];
    for (const change of changes) results.push(await written({ ...VALID_BODY, ...change }));
    expect(new Set(results).size).toBe(changes.length + 1);
  });

  test("any other path gives 404", async () => {
    const { env, db } = await setup();
    const response = await handleRequest(
      new Request("https://usage.dukto.app/v1/other", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(VALID_BODY),
      }),
      env,
      NOW,
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Not found");
    expect(await readAll(db)).toEqual([]);
    db.close();
  });

  test("any other method gives 405", async () => {
    const { env, db } = await setup();
    for (const method of ["GET", "PUT", "DELETE"]) {
      const response = await handleRequest(request({ method }), env, NOW);
      expect(response.status).toBe(405);
    }
    expect(await readAll(db)).toEqual([]);
    db.close();
  });

  test("error responses have no CORS header or cookie", async () => {
    const { env, db } = await setup();
    const response = await handleRequest(request({ method: "GET" }), env, NOW);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(response.headers.get("Set-Cookie")).toBeNull();
    db.close();
  });

  test("a second report on the same day accumulates", async () => {
    const { env, db } = await setup();
    expect((await handleRequest(request(), env, NOW)).status).toBe(204);
    expect((await handleRequest(request(), env, NOW)).status).toBe(204);
    const rows = await readAll(db);
    expect(rows.find((row) => row.name === "version")?.count).toBe(2);
    expect(rows.find((row) => row.name === "day_use")?.count).toBe(2);
    db.close();
  });
});

describe("content checks", () => {
  test("a non-JSON content type gives 415 and writes nothing", async () => {
    const { env, db } = await setup();
    const response = await handleRequest(
      request({ headers: { "Content-Type": "text/plain" } }),
      env,
      NOW,
    );
    expect(response.status).toBe(415);
    expect(await readAll(db)).toEqual([]);
    db.close();
  });

  test("a content type with parameters is accepted", async () => {
    const { env, db } = await setup();
    const response = await handleRequest(
      request({ headers: { "Content-Type": "application/json; charset=utf-8" } }),
      env,
      NOW,
    );
    expect(response.status).toBe(204);
    db.close();
  });

  test("a body over 2048 bytes gives 413 even when Content-Length lies", async () => {
    const { env, db } = await setup();
    const big = JSON.stringify({ ...VALID_BODY, padding: "x".repeat(3000) });
    const response = await handleRequest(
      request({ headers: { "Content-Length": "10" } }, big),
      env,
      NOW,
    );
    expect(response.status).toBe(413);
    expect(await readAll(db)).toEqual([]);
    db.close();
  });

  test("a body of exactly 2048 bytes is not rejected for size", async () => {
    const { env, db } = await setup();
    // Pad with whitespace so the size is exact and the JSON stays valid.
    const base = JSON.stringify(VALID_BODY);
    const padded = base + " ".repeat(2048 - base.length);
    const response = await handleRequest(request({}, padded), env, NOW);
    expect(response.status).toBe(204);
    db.close();
  });

  test("an invalid body gives 400 and writes nothing", async () => {
    const { env, db } = await setup();
    const bad = { ...VALID_BODY, system: "beos" };
    expect((await handleRequest(request({}, bad), env, NOW)).status).toBe(400);
    expect(await readAll(db)).toEqual([]);
    db.close();
  });

  test("a connection that ends in the middle of the body gives 400", async () => {
    const { env, db } = await setup();
    const broken = {
      url: "https://usage.dukto.app/v1/daily",
      method: "POST",
      headers: new Headers({ "Content-Type": "application/json" }),
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"list":1'));
        },
        pull(controller) {
          controller.error(new Error("connection reset by peer"));
        },
      }),
    } as unknown as Request;
    expect((await handleRequest(broken, env, NOW)).status).toBe(400);
    expect(await readAll(db)).toEqual([]);
    db.close();
  });

  test("an empty body gives 400", async () => {
    const { env, db } = await setup();
    const response = await handleRequest(request({}, ""), env, NOW);
    expect(response.status).toBe(400);
    db.close();
  });

  test("check order: method before rate limit and content type before size", async () => {
    const { env, db } = await setup();
    // Wrong method with wrong content type: 405 wins.
    const wrongMethod = await handleRequest(
      request({ method: "GET", headers: { "Content-Type": "text/plain" } }),
      env,
      NOW,
    );
    expect(wrongMethod.status).toBe(405);
    // Wrong content type with an oversized body: 415 wins over 413.
    const wrongType = await handleRequest(
      request({ headers: { "Content-Type": "text/plain" } }, "x".repeat(3000)),
      env,
      NOW,
    );
    expect(wrongType.status).toBe(415);
    db.close();
  });
});

describe("rate limiting", () => {
  test("the eleventh request from one address gives 429", async () => {
    const { env, db } = await setup();
    const withIp = (ip: string) => request({ headers: { "CF-Connecting-IP": ip } });
    for (let i = 0; i < 10; i += 1) {
      expect((await handleRequest(withIp("203.0.113.7"), env, NOW)).status).toBe(204);
    }
    expect((await handleRequest(withIp("203.0.113.7"), env, NOW)).status).toBe(429);
    // A different address still passes.
    expect((await handleRequest(withIp("203.0.113.8"), env, NOW)).status).toBe(204);
    db.close();
  });

  test("a missing address uses a fixed key and the address is never stored", async () => {
    const { env, db, keys } = await setup();
    const response = await handleRequest(request(), env, NOW);
    expect(response.status).toBe(204);
    expect(keys).toEqual(["unknown"]);
    const withIp = await handleRequest(
      request({ headers: { "CF-Connecting-IP": "203.0.113.7" } }),
      env,
      NOW,
    );
    expect(withIp.status).toBe(204);
    expect(keys).toEqual(["unknown", "203.0.113.7"]);
    const rows = await readAll(db);
    expect(JSON.stringify(rows)).not.toContain("203.0.113");
    db.close();
  });
});

describe("database failures", () => {
  test("a report that fails at its last row writes none of them", async () => {
    const { env, db } = await setup();
    await db
      .prepare(
        "CREATE TRIGGER fail_last BEFORE INSERT ON usage WHEN NEW.name = 'route' AND NEW.value = 'direct' BEGIN SELECT RAISE(ABORT, 'full'); END",
      )
      .run();
    expect((await handleRequest(request(), env, NOW)).status).toBe(503);
    expect(await readAll(db)).toEqual([]);
    db.close();
  });

  test("a failing database gives 503 without details", async () => {
    const { env, db } = await setup();
    const broken: D1Database = {
      prepare() {
        throw new Error("secret internal detail");
      },
      async batch() {
        throw new Error("secret internal detail");
      },
    };
    const response = await handleRequest(request(), { ...env, DB: broken }, NOW);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("Service unavailable");
    db.close();
  });
});

describe("scheduled purge", () => {
  test("a failure is not hidden", async () => {
    const { env, db } = await setup();
    await db.prepare("DROP TABLE usage").run();
    let failed = false;
    await handleScheduled(env, NOW).catch(() => {
      failed = true;
    });
    expect(failed).toBeTrue();
    db.close();
  });

  test("runs the daily purge through the handler", async () => {
    const { env, db } = await setup();
    await db.batch([
      db
        .prepare("INSERT INTO usage (day, name, value, count) VALUES (?, ?, ?, ?)")
        .bind("2024-01-01", "day_use", "all", 1),
      db
        .prepare("INSERT INTO usage (day, name, value, count) VALUES (?, ?, ?, ?)")
        .bind("2026-12-29", "day_use", "all", 1),
    ]);
    await handleScheduled(env, NOW);
    const rows = await readAll(db);
    expect(rows).toEqual([{ day: "2026-12-29", name: "day_use", value: "all", count: 1 }]);
    db.close();
  });
});
