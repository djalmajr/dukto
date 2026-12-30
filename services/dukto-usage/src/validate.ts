export const SYSTEMS = ["macos", "windows", "linux", "android", "ios"] as const;
export type System = (typeof SYSTEMS)[number];

export const FAILURE_REASONS = [
  "connection_lost",
  "timeout",
  "disk_full",
  "permission_denied",
  "file_not_found",
  "device_unavailable",
  "incompatible_version",
  "invalid_data",
  "other",
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export const ROUTES = ["local", "direct", "relay"] as const;
export type Route = (typeof ROUTES)[number];

export interface DailyReport {
  list: 1;
  version: string;
  system: System;
  first_of_month: boolean;
  found_device: boolean;
  transfers: {
    completed: number;
    canceled: number;
    failed: Partial<Record<FailureReason, number>>;
  };
  routes: Record<Route, number>;
}

export interface UsageRow {
  day: string;
  name: string;
  value: string;
  count: number;
}

/** Three numbers of up to 3 digits, each written in one way only. */
const VERSION = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 1000;
}

/** The report in the body, or `null` when it is not exactly what the app sends. */
export function readReport(bytes: Uint8Array): DailyReport | null {
  try {
    return validateReport(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch {
    return null;
  }
}

export function validateReport(value: unknown): DailyReport | null {
  if (!isRecord(value)) return null;
  if (
    !hasExactlyKeys(value, [
      "list",
      "version",
      "system",
      "first_of_month",
      "found_device",
      "transfers",
      "routes",
    ])
  ) {
    return null;
  }
  if (value.list !== 1) return null;
  if (typeof value.version !== "string") return null;
  if (!VERSION.test(value.version)) return null;
  if (typeof value.system !== "string") return null;
  if (!(SYSTEMS as readonly string[]).includes(value.system)) return null;
  if (typeof value.first_of_month !== "boolean") return null;
  if (typeof value.found_device !== "boolean") return null;

  if (!isRecord(value.transfers)) return null;
  if (!hasExactlyKeys(value.transfers, ["completed", "canceled", "failed"])) {
    return null;
  }
  if (!isCount(value.transfers.completed)) return null;
  if (!isCount(value.transfers.canceled)) return null;
  if (!isRecord(value.transfers.failed)) return null;
  const failed: Partial<Record<FailureReason, number>> = {};
  for (const [key, failedCount] of Object.entries(value.transfers.failed)) {
    if (!(FAILURE_REASONS as readonly string[]).includes(key)) return null;
    if (!isCount(failedCount)) return null;
    failed[key as FailureReason] = failedCount;
  }

  if (!isRecord(value.routes)) return null;
  if (!hasExactlyKeys(value.routes, ["local", "direct", "relay"])) return null;
  if (!isCount(value.routes.local)) return null;
  if (!isCount(value.routes.direct)) return null;
  if (!isCount(value.routes.relay)) return null;

  return {
    list: 1,
    version: value.version,
    system: value.system as System,
    first_of_month: value.first_of_month,
    found_device: value.found_device,
    transfers: {
      completed: value.transfers.completed as number,
      canceled: value.transfers.canceled as number,
      failed,
    },
    routes: {
      local: value.routes.local as number,
      direct: value.routes.direct as number,
      relay: value.routes.relay as number,
    },
  };
}

/**
 * Rows for a report, excluding the `version` row. The version row goes
 * through a separate statement that enforces the per-day distinct-version
 * cap atomically; see db.ts. Rows whose count is 0 are not produced.
 */
export function buildRows(report: DailyReport, day: string): UsageRow[] {
  const rows: UsageRow[] = [
    { day, name: "system", value: report.system, count: 1 },
    { day, name: "day_use", value: "all", count: 1 },
  ];
  if (report.first_of_month) {
    rows.push({ day, name: "month_use", value: "all", count: 1 });
  }
  rows.push({
    day,
    name: "found_device",
    value: report.found_device ? "yes" : "no",
    count: 1,
  });
  if (report.transfers.completed > 0) {
    rows.push({
      day,
      name: "transfers",
      value: "completed",
      count: report.transfers.completed,
    });
  }
  if (report.transfers.canceled > 0) {
    rows.push({
      day,
      name: "transfers",
      value: "canceled",
      count: report.transfers.canceled,
    });
  }
  for (const reason of FAILURE_REASONS) {
    const failedCount = report.transfers.failed[reason];
    if (failedCount !== undefined && failedCount > 0) {
      rows.push({ day, name: "failure", value: reason, count: failedCount });
    }
  }
  for (const route of ROUTES) {
    const routeCount = report.routes[route];
    if (routeCount > 0) {
      rows.push({ day, name: "route", value: route, count: routeCount });
    }
  }
  return rows;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function utcDay(now: Date): string {
  return `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-${pad2(now.getUTCDate())}`;
}

/**
 * First day that is older than 24 months: rows with `day < retentionCutoffDay(now)`
 * are deleted. A row dated exactly 24 months before `now` is kept.
 */
export function retentionCutoffDay(now: Date): string {
  const year = now.getUTCFullYear() - 2;
  const month = now.getUTCMonth();
  const lastDayOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(now.getUTCDate(), lastDayOfMonth);
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}
