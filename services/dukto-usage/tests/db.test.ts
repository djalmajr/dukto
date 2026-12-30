import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { purgeOlderThan24Months, rowStatement, versionStatement } from "../src/db.ts";
import type { D1Database } from "../src/types.ts";
import { SqliteDatabase } from "./sqlite.ts";
const MIGRATION = readFileSync(
  fileURLToPath(new URL("../migrations/0001_create_usage.sql", import.meta.url)),
  "utf8",
);

function migratedDb(): SqliteDatabase {
  return SqliteDatabase.inMemory();
}

async function applyMigration(db: D1Database): Promise<void> {
  await db.prepare(MIGRATION).run();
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

describe("migration", () => {
  test("creates one WITHOUT ROWID table with a single composite key and no other index", async () => {
    const db = migratedDb();
    await applyMigration(db);
    const { results: tables } = await db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'usage'")
      .all<{ sql: string }>();
    expect(tables).toHaveLength(1);
    expect(tables[0].sql).toMatch(/WITHOUT ROWID/);
    expect(tables[0].sql).toMatch(/PRIMARY KEY \(day, name, value\)/);
    const { results: indexes } = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all<{ name: string }>();
    expect(indexes).toEqual([]);
    db.close();
  });
});

describe("version cap", () => {
  test("counts the first 40 distinct versions and puts later new ones under other", async () => {
    const db = migratedDb();
    await applyMigration(db);
    for (let i = 0; i < 45; i += 1) {
      await db.batch([versionStatement(db, "2026-12-29", `1.0.${i}`)]);
    }
    const rows = await readAll(db);
    const versionRows = rows.filter((row) => row.name === "version");
    expect(versionRows).toHaveLength(41);
    expect(versionRows.find((row) => row.value === "other")?.count).toBe(5);
    expect(versionRows.filter((row) => row.value !== "other")).toHaveLength(40);
    db.close();
  });

  test("increments an existing version instead of counting it as new", async () => {
    const db = migratedDb();
    await applyMigration(db);
    await db.batch([versionStatement(db, "2026-12-29", "1.0.0")]);
    await db.batch([versionStatement(db, "2026-12-29", "1.0.0")]);
    const rows = await readAll(db);
    expect(rows).toEqual([{ day: "2026-12-29", name: "version", value: "1.0.0", count: 2 }]);
    db.close();
  });

  test("the cap is per day", async () => {
    const db = migratedDb();
    await applyMigration(db);
    for (let i = 0; i < 40; i += 1) {
      await db.batch([versionStatement(db, "2026-12-28", `1.0.${i}`)]);
    }
    await db.batch([versionStatement(db, "2026-12-29", "9.9.9")]);
    const rows = (await readAll(db)).filter(
      (row) => row.day === "2026-12-29" && row.name === "version",
    );
    expect(rows).toEqual([{ day: "2026-12-29", name: "version", value: "9.9.9", count: 1 }]);
    db.close();
  });
});

describe("batch atomicity", () => {
  test("a failing last statement writes nothing", async () => {
    const db = migratedDb();
    await applyMigration(db);
    const good = rowStatement(db, {
      day: "2026-12-29",
      name: "day_use",
      value: "all",
      count: 1,
    });
    const bad = db.prepare("INSERT INTO missing_table VALUES (?)").bind(1);
    let threw = false;
    try {
      await db.batch([good, bad]);
    } catch {
      threw = true;
    }
    expect(threw).toBeTrue();
    expect(await readAll(db)).toEqual([]);
    db.close();
  });

  test("accumulating the same row adds counts", async () => {
    const db = migratedDb();
    await applyMigration(db);
    const row = { day: "2026-12-29", name: "route", value: "local", count: 3 };
    await db.batch([rowStatement(db, row)]);
    await db.batch([rowStatement(db, row)]);
    expect(await readAll(db)).toEqual([
      { day: "2026-12-29", name: "route", value: "local", count: 6 },
    ]);
    db.close();
  });
});

describe("retention", () => {
  test("deletes rows older than 24 months and keeps the day exactly 24 months old", async () => {
    const db = migratedDb();
    await applyMigration(db);
    await db.batch([
      rowStatement(db, { day: "2024-12-28", name: "day_use", value: "all", count: 1 }),
      rowStatement(db, { day: "2024-12-29", name: "day_use", value: "all", count: 1 }),
      rowStatement(db, { day: "2026-12-29", name: "day_use", value: "all", count: 1 }),
    ]);
    await purgeOlderThan24Months(db, new Date("2026-12-29T12:00:00Z"));
    expect(await readAll(db)).toEqual([
      { day: "2024-12-29", name: "day_use", value: "all", count: 1 },
      { day: "2026-12-29", name: "day_use", value: "all", count: 1 },
    ]);
    db.close();
  });
});
