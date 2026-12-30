import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { validateReport } from "../src/validate.ts";

// The exact JSON the app builds for one snapshot. The Rust test in
// src-tauri/src/usage/send.rs builds the same report from the same
// totals and compares it, parsed, with this file.
const FIXTURE = JSON.parse(
  readFileSync(fileURLToPath(new URL("./report-from-app.json", import.meta.url)), "utf8"),
) as Record<string, unknown>;

describe("report-from-app.json", () => {
  test("validateReport accepts the report the app sends", () => {
    const report = validateReport(FIXTURE);
    expect(report).not.toBeNull();
    expect(report).toEqual({
      list: 1,
      version: "0.3.1",
      system: "macos",
      first_of_month: true,
      found_device: true,
      transfers: {
        completed: 3,
        canceled: 1,
        failed: { connection_lost: 1 },
      },
      routes: { local: 3, direct: 1, relay: 0 },
    });
  });

  test("the fixture has exactly the keys the service accepts", () => {
    expect(Object.keys(FIXTURE).sort()).toEqual([
      "first_of_month",
      "found_device",
      "list",
      "routes",
      "system",
      "transfers",
      "version",
    ]);
  });
});
