import { describe, expect, test } from "bun:test";
import {
  type DailyReport,
  buildRows,
  readReport,
  retentionCutoffDay,
  utcDay,
  validateReport,
} from "../src/validate.ts";

const VALID: Record<string, unknown> = {
  list: 1,
  version: "0.4.0",
  system: "macos",
  first_of_month: true,
  found_device: true,
  transfers: {
    completed: 3,
    canceled: 1,
    failed: { connection_lost: 1 },
  },
  routes: { local: 3, direct: 1, relay: 0 },
};

function clone(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function validReport(): DailyReport {
  const parsed = validateReport(clone(VALID));
  if (parsed === null) throw new Error("fixture should validate");
  return parsed;
}

const read = (text: string) => readReport(new TextEncoder().encode(text));
const withText = (from: string, to: string) => {
  const text = JSON.stringify(VALID);
  if (!text.includes(from)) throw new Error(`the fixture has no ${from}`);
  return read(text.replace(from, to));
};

describe("readReport", () => {
  test("reads the example", () => {
    expect(read(JSON.stringify(VALID))).toEqual(validReport());
  });

  test("refuses text that is not one JSON object in UTF-8", () => {
    for (const text of [
      "",
      "{",
      "{} {}",
      "null",
      "1",
      "[]",
      `${"[".repeat(900)}${"]".repeat(900)}`,
    ])
      expect(read(text)).toBeNull();
    const bytes = new TextEncoder().encode(JSON.stringify(VALID));
    bytes[bytes.indexOf("m".charCodeAt(0))] = 0xff;
    expect(readReport(bytes)).toBeNull();
  });

  test("refuses the names of the prototype as fields", () => {
    for (const name of ["__proto__", "constructor", "toString"]) {
      expect(withText('"list":1', `"list":1,"${name}":{}`)).toBeNull();
      expect(withText('"connection_lost":1', `"${name}":1`)).toBeNull();
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("a repeated key keeps only its last value, which follows the same rules", () => {
    expect(withText('"list":1', '"list":2,"list":1')).toEqual(validReport());
    expect(withText('"list":1', '"list":1,"list":2')).toBeNull();
  });
});

describe("validateReport", () => {
  test("accepts the example", () => {
    expect(validateReport(clone(VALID))).toEqual(validReport());
  });

  test("accepts version bounds and an empty failed object", () => {
    const input = clone(VALID);
    input.version = "999.999.999";
    const transfers = input.transfers as Record<string, unknown>;
    transfers.failed = {};
    expect(validateReport(input)?.version).toBe("999.999.999");
  });

  test("rejects a missing field", () => {
    const { routes: _omitted, ...input } = clone(VALID);
    expect(validateReport(input)).toBeNull();
  });

  test("rejects an unknown top-level field", () => {
    const input = clone(VALID);
    input.extra = 1;
    expect(validateReport(input)).toBeNull();
  });

  test("rejects an unknown nested field", () => {
    const input = clone(VALID);
    (input.transfers as Record<string, unknown>).extra = 1;
    expect(validateReport(input)).toBeNull();
  });

  test("rejects a number as text", () => {
    const input = clone(VALID);
    (input.transfers as Record<string, unknown>).completed = "3";
    expect(validateReport(input)).toBeNull();
  });

  test("rejects a negative number", () => {
    const input = clone(VALID);
    (input.routes as Record<string, unknown>).local = -1;
    expect(validateReport(input)).toBeNull();
  });

  test("rejects 1001 and accepts 1000", () => {
    const tooBig = clone(VALID);
    (tooBig.routes as Record<string, unknown>).local = 1001;
    expect(validateReport(tooBig)).toBeNull();
    const atLimit = clone(VALID);
    (atLimit.routes as Record<string, unknown>).local = 1000;
    expect(validateReport(atLimit)?.routes.local).toBe(1000);
  });

  test("rejects a fraction", () => {
    const input = clone(VALID);
    (input.transfers as Record<string, unknown>).completed = 1.5;
    expect(validateReport(input)).toBeNull();
  });

  test("rejects list other than 1", () => {
    const input = clone(VALID);
    input.list = 2;
    expect(validateReport(input)).toBeNull();
  });

  test("rejects malformed versions", () => {
    for (const version of [
      "1.0",
      "1.0.0.0",
      "1000.0.0",
      "v1.0.0",
      "1.0.x",
      "",
      "01.0.0",
      "1.0.0\n",
      "00.4.0",
    ]) {
      const input = clone(VALID);
      input.version = version;
      expect(validateReport(input)).toBeNull();
    }
  });

  test("rejects an unknown system", () => {
    const input = clone(VALID);
    input.system = "beos";
    expect(validateReport(input)).toBeNull();
  });

  test("rejects an unknown failure reason", () => {
    const input = clone(VALID);
    (input.transfers as Record<string, unknown>).failed = { mysterious: 1 };
    expect(validateReport(input)).toBeNull();
  });

  test("rejects an array in place of an object", () => {
    const input = clone(VALID);
    input.transfers = [];
    expect(validateReport(input)).toBeNull();
    const input2 = clone(VALID);
    (input2.transfers as Record<string, unknown>).failed = [];
    expect(validateReport(input2)).toBeNull();
  });

  test("rejects a non-boolean flag", () => {
    const input = clone(VALID);
    input.first_of_month = "true";
    expect(validateReport(input)).toBeNull();
  });

  test("rejects a null body and an array body", () => {
    expect(validateReport(null)).toBeNull();
    expect(validateReport([])).toBeNull();
  });
});

describe("buildRows", () => {
  test("keeps every dimension in its own row and skips zero counts", () => {
    const rows = buildRows(validReport(), "2026-12-29");
    expect(rows).toEqual([
      { day: "2026-12-29", name: "system", value: "macos", count: 1 },
      { day: "2026-12-29", name: "day_use", value: "all", count: 1 },
      { day: "2026-12-29", name: "month_use", value: "all", count: 1 },
      { day: "2026-12-29", name: "found_device", value: "yes", count: 1 },
      { day: "2026-12-29", name: "transfers", value: "completed", count: 3 },
      { day: "2026-12-29", name: "transfers", value: "canceled", count: 1 },
      { day: "2026-12-29", name: "failure", value: "connection_lost", count: 1 },
      { day: "2026-12-29", name: "route", value: "local", count: 3 },
      { day: "2026-12-29", name: "route", value: "direct", count: 1 },
    ]);
  });

  test("omits month_use when first_of_month is false and maps found_device to no", () => {
    const report = validReport();
    report.first_of_month = false;
    report.found_device = false;
    const rows = buildRows(report, "2026-12-29");
    expect(rows.some((row) => row.name === "month_use")).toBeFalse();
    expect(rows.find((row) => row.name === "found_device")).toEqual({
      day: "2026-12-29",
      name: "found_device",
      value: "no",
      count: 1,
    });
  });

  test("omits all zero-count rows", () => {
    const report = validReport();
    report.transfers.completed = 0;
    report.transfers.canceled = 0;
    report.transfers.failed = { timeout: 0 };
    report.routes = { local: 0, direct: 0, relay: 0 };
    const rows = buildRows(report, "2026-12-29");
    expect(rows).toEqual([
      { day: "2026-12-29", name: "system", value: "macos", count: 1 },
      { day: "2026-12-29", name: "day_use", value: "all", count: 1 },
      { day: "2026-12-29", name: "month_use", value: "all", count: 1 },
      { day: "2026-12-29", name: "found_device", value: "yes", count: 1 },
    ]);
  });
});

describe("dates", () => {
  test("utcDay uses the UTC date with no time of day", () => {
    expect(utcDay(new Date("2026-12-29T23:59:59Z"))).toBe("2026-12-29");
    expect(utcDay(new Date("2026-01-01T00:00:00Z"))).toBe("2026-01-01");
  });

  test("retention cutoff keeps a day exactly 24 months old", () => {
    expect(retentionCutoffDay(new Date("2026-12-29T00:00:00Z"))).toBe("2024-12-29");
  });

  test("retention cutoff clamps February 29 to February 28", () => {
    expect(retentionCutoffDay(new Date("2024-02-29T12:00:00Z"))).toBe("2022-02-28");
  });
});
