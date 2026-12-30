import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);

function read(path: string): string {
  return readFileSync(fileURLToPath(new URL(path, root)), "utf8");
}

test("the Mac App Store version can save in Downloads, its default folder", () => {
  // Without this permission, the sandbox refuses every received file (error 513).
  const settings = read("src-tauri/src/state/settings.rs");
  const entitlements = read("src-tauri/Entitlements.mas.plist");
  expect(settings).toContain("dirs::download_dir()");
  for (const name of [
    "app-sandbox",
    "files.bookmarks.app-scope",
    "files.downloads.read-write",
    "files.user-selected.read-write",
  ]) {
    expect(entitlements).toMatch(
      new RegExp(`<key>com\\.apple\\.security\\.${name.replaceAll(".", "\\.")}</key>\\s*<true/>`),
    );
  }
});
