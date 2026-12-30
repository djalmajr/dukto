import type { D1Database, D1PreparedStatement } from "./types.ts";
import { type DailyReport, type UsageRow, buildRows, retentionCutoffDay } from "./validate.ts";

export const MAX_DISTINCT_VERSIONS = 40;

const UPSERT_SQL = `INSERT INTO usage (day, name, value, count) VALUES (?, ?, ?, ?)
ON CONFLICT(day, name, value) DO UPDATE SET count = count + excluded.count`;

// One statement, so the cap is decided under the write lock: an existing
// version is incremented, a new version is inserted while fewer than 40
// distinct versions exist for the day, and any further new version is
// counted under "other". "other" can never be a real version, because a
// version is three numbers.
const VERSION_SQL = `INSERT INTO usage (day, name, value, count)
SELECT ?, 'version',
CASE WHEN EXISTS (SELECT 1 FROM usage WHERE day = ? AND name = 'version' AND value = ?) THEN ?
WHEN (SELECT COUNT(*) FROM usage WHERE day = ? AND name = 'version' AND value <> 'other') < ${MAX_DISTINCT_VERSIONS} THEN ?
ELSE 'other' END, 1
ON CONFLICT(day, name, value) DO UPDATE SET count = count + 1`;

const PURGE_SQL = "DELETE FROM usage WHERE day < ?";

export function rowStatement(db: D1Database, row: UsageRow): D1PreparedStatement {
  return db.prepare(UPSERT_SQL).bind(row.day, row.name, row.value, row.count);
}

export function versionStatement(
  db: D1Database,
  day: string,
  version: string,
): D1PreparedStatement {
  return db.prepare(VERSION_SQL).bind(day, day, version, version, day, version);
}

export function buildStatements(
  db: D1Database,
  report: DailyReport,
  day: string,
): D1PreparedStatement[] {
  return [
    versionStatement(db, day, report.version),
    ...buildRows(report, day).map((row) => rowStatement(db, row)),
  ];
}

export async function purgeOlderThan24Months(db: D1Database, now: Date): Promise<void> {
  await db.prepare(PURGE_SQL).bind(retentionCutoffDay(now)).run();
}
