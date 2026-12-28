// Says whether a change needs the native tests, which take most of the time of the CI.
// Lint, the tests in TypeScript, and the compilation of the app always run.
// Usage: git diff --name-only --no-renames <base> <head> | node scripts/affected-checks.mjs
import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** Files that no native test reads. Any other file, also a new kind of file, needs them. */
const WITHOUT_NATIVE_TESTS = [
  /^docs\//,
  /^site\//,
  /^[^/]+\.md$/,
  /^tests\/e2e\//,
  // The native side reads the texts in src/routes/locales.
  /^src\/(?!routes\/locales\/).+\.(ts|tsx|css)$/,
];

export function needsNativeTests(files) {
  if (files.length === 0) return true;
  return files.some((file) => !WITHOUT_NATIVE_TESTS.some((pattern) => pattern.test(file)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = readFileSync(0, "utf8").split("\n").filter(Boolean);
  console.log(`native=${needsNativeTests(files)}`);
}
