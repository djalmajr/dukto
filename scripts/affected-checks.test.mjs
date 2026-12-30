import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { needsNativeTests } from "./affected-checks.mjs";

const root = path.resolve(import.meta.dir, "..");

test("documentation, the website, the screens, and their tests skip the native tests", () => {
  expect(
    needsNativeTests([
      "README.md",
      "docs/guides/development.md",
      "site/src/App.tsx",
      "src/app.tsx",
      "src/styles/globals.css",
      "tests/e2e/phone.e2e.ts",
    ]),
  ).toBe(false);
});

test("one file that may reach the native side is enough to run them", () => {
  for (const file of [
    "src-tauri/src/lib.rs",
    "src-tauri/README.md",
    "crates/dukto-admission/src/lib.rs",
    "services/dukto-gateway/Cargo.lock",
    "services/dukto-usage/src/lib.rs",
    "services/dukto-usage/Cargo.toml",
    "src/routes/locales/pt.json",
    "scripts/test-cli.mjs",
    "package.json",
    "bun.lock",
    ".github/workflows/ci.yml",
    "a-new-folder/file.md",
  ]) {
    expect([file, needsNativeTests(["docs/README.md", file])]).toEqual([file, true]);
  }
});

test("an empty list runs them, because it can be a mistake", () => {
  expect(needsNativeTests([])).toBe(true);
});

test("every file outside src-tauri that the native side includes runs them", () => {
  const included = [];
  for (const folder of ["src-tauri/src", "crates", "services"]) {
    for (const entry of readdirSync(path.join(root, folder), { recursive: true })) {
      if (!entry.endsWith(".rs") || entry.split(path.sep).includes("target")) continue;
      const source = path.join(root, folder, entry);
      for (const [, file] of readFileSync(source, "utf8").matchAll(
        /include_(?:str|bytes)!\(\s*"([^"]+)"/g,
      )) {
        const fromRoot = path.relative(root, path.resolve(path.dirname(source), file));
        // Git gives the paths with this separator on every system.
        included.push(fromRoot.split(path.sep).join("/"));
      }
    }
  }
  expect(included).toContain("src/routes/locales/en.json");
  for (const file of included) expect([file, needsNativeTests([file])]).toEqual([file, true]);
});
