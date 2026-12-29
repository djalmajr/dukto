// Checks that the usage catalog in docs/ux only names flows, criteria, files and tests that exist.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const PLATFORMS = ["macos", "windows", "linux", "android", "ios"];
const TEST_LAYERS = ["unit", "contract", "rust", "tear", "e2e"];
const GAP_LAYERS = [
  "unit",
  "rust",
  "tear-property-front",
  "tear-property-rust",
  "tear-model-front",
  "tear-model-rust",
  "tear-concurrency-front",
  "tear-concurrency-rust",
  "e2e",
];
const NOT_MAPS = ["README.md", "surfaces.md"];

function markdownFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith(".md"))
    .sort();
}

function readFrontmatter(text) {
  const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1] ?? "";
  return (key) => header.match(new RegExp(`^${key}:[ \\t]*(.+?)[ \\t]*$`, "m"))?.[1] ?? "";
}

/** The cells of each table row, without the header and the separator. */
function tableRows(text) {
  const lines = text.split(/\r?\n/);
  return lines.flatMap((line, index) => {
    if (!line.startsWith("|") || /^[|\s:-]+$/.test(line)) return [];
    if (/^\|[\s:|-]*-[\s:|-]*$/.test(lines[index + 1] ?? "")) return [];
    const cells = line
      .replace(/^\||\|\s*$/g, "")
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim().replaceAll("\\|", "|"));
    return [{ cells, line: index + 1 }];
  });
}

const code = (cell) => cell.match(/^`(.+)`$/)?.[1] ?? "";

/** Every test declared in a file, in order. A repeated name appears more than once. */
export function declaredTests(file, source) {
  // Tests in a block comment do not run. Line comments never match, because a test starts its line.
  const text = source.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, "");
  if (file.endsWith(".rs")) {
    const pattern =
      /^[ \t]*#\[(?:tokio::)?test\b[^\n]*\n((?:[ \t]*(?:#\[|\/\/)[^\n]*\n)*)[ \t]*(?:pub )?(?:async )?fn (\w+)/gm;
    return [...text.matchAll(pattern)].map((match) => {
      const before = text.slice(0, match.index).match(/(?:^[ \t]*#\[[^\n]*\n)*$/m)?.[0] ?? "";
      return { name: match[2], skipped: /#\[ignore\b/.test(before + match[1]) };
    });
  }
  if (/\.(?:tear|system)\.tsx?$/.test(file)) {
    return [...text.matchAll(/^ {2}id: "((?:[^"\\]|\\.)+)"/gm)].map((match) => ({
      name: match[1],
      skipped: false,
    }));
  }
  const pattern = /^[ \t]*(?:test|it|propTest)((?:\.\w+)*)\(\s*(["'`])((?:(?!\2)[^\\]|\\.)*)\2/gm;
  return [...text.matchAll(pattern)].map((match) => ({
    name: match[3].replace(/\\(.)/g, "$1"),
    skipped: /\.(?:skip|todo)\b/.test(match[1]),
  }));
}

function isFile(root, file) {
  // Only paths inside the repository are valid.
  if (!file || path.isAbsolute(file) || file.split(/[\\/]/).includes("..")) return false;
  return statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile() ?? false;
}

function readFlows(root, errors) {
  const flows = new Map();
  const directory = path.join(root, "docs/ux/flows");
  for (const file of markdownFiles(directory)) {
    const text = readFileSync(path.join(directory, file), "utf8");
    const where = `docs/ux/flows/${file.replaceAll("\\", "/")}`;
    const field = readFrontmatter(text);
    const id = field("id");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
      errors.push(`${where}: missing or invalid id`);
      continue;
    }
    if (path.basename(file, ".md") !== id) errors.push(`${where}: the file name is not "${id}"`);
    if (flows.has(id)) {
      errors.push(`${where}: the flow "${id}" already exists in ${flows.get(id).where}`);
      continue;
    }
    const persona = field("persona");
    if (!persona || !isFile(root, `docs/ux/personas/${persona}.md`))
      errors.push(`${where}: the persona "${persona}" does not exist`);
    const platforms = field("platforms")
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((platform) => platform.trim());
    for (const platform of platforms)
      if (!PLATFORMS.includes(platform)) errors.push(`${where}: unknown platform "${platform}"`);
    const criteria = [...text.matchAll(/^- \*\*(C\d+)\*\* \S/gm)].map((match) => match[1]);
    if (criteria.length === 0) errors.push(`${where}: no criteria`);
    if (new Set(criteria).size !== criteria.length) errors.push(`${where}: repeated criterion`);
    flows.set(id, { where, criteria: new Set(criteria) });
  }
  if (flows.size === 0) errors.push("docs/ux/flows: no flows");
  return flows;
}

function checkTest(root, tests, { layer, file, name }) {
  if (!TEST_LAYERS.includes(layer)) return `unknown test layer "${layer}"`;
  if (!isFile(root, file)) return `the file "${file}" does not exist`;
  if (!tests.has(file))
    tests.set(file, declaredTests(file, readFileSync(path.join(root, file), "utf8")));
  const found = tests.get(file).filter((test) => test.name === name);
  if (!name || found.length === 0) return `the test "${name}" does not exist in ${file}`;
  if (found.length > 1) return `the test name "${name}" appears ${found.length} times in ${file}`;
  if (found[0].skipped) return `the test "${name}" is skipped in ${file}`;
  return null;
}

export function auditUxCatalog(root) {
  const errors = [];
  const flows = readFlows(root, errors);
  const tests = new Map();
  const entries = new Map();

  const directory = path.join(root, "docs/ux/coverage");
  for (const file of markdownFiles(directory).filter((name) => !NOT_MAPS.includes(name))) {
    const text = readFileSync(path.join(directory, file), "utf8");
    const headings = [...text.matchAll(/^## (\S+)[ \t]*$/gm)].map((match) => ({
      id: match[1],
      line: text.slice(0, match.index).split("\n").length,
    }));
    for (const { id, line } of headings)
      if (!flows.has(id))
        errors.push(`docs/ux/coverage/${file}:${line}: the flow "${id}" does not exist`);
    for (const { cells, line } of tableRows(text)) {
      const where = `docs/ux/coverage/${file}:${line}`;
      const id = headings.findLast((heading) => heading.line < line)?.id;
      const flow = flows.get(id);
      if (!flow) {
        if (!id) errors.push(`${where}: the line is not below a flow`);
        continue;
      }
      const [criterion, state, layer, fileCell, testCell, note] = cells;
      if (!flow.criteria.has(criterion)) {
        errors.push(`${where}: the criterion "${criterion}" does not exist in "${id}"`);
        continue;
      }
      const key = `${id} ${criterion}`;
      if (!entries.has(key)) entries.set(key, []);
      entries.get(key).push({ state, layer });
      if (state === "test") {
        const error = checkTest(root, tests, { layer, file: code(fileCell), name: code(testCell) });
        if (error) errors.push(`${where}: ${error}`);
      } else if (state === "gap") {
        if (!GAP_LAYERS.includes(layer)) errors.push(`${where}: unknown gap layer "${layer}"`);
        if (!note) errors.push(`${where}: the gap does not say what to check`);
      } else errors.push(`${where}: unknown state "${state}"`);
    }
  }

  const counts = { flows: flows.size, criteria: 0, covered: 0, partial: 0, gap: 0, surfaces: 0 };
  for (const [id, { where, criteria }] of flows) {
    for (const criterion of criteria) {
      counts.criteria += 1;
      const lines = entries.get(`${id} ${criterion}`) ?? [];
      const gaps = lines.filter((line) => line.state === "gap").length;
      if (lines.length === 0) errors.push(`${where}: ${criterion} is not in the coverage map`);
      else if (gaps === 0 && lines.every((line) => line.layer === "contract"))
        errors.push(`${where}: ${criterion} has only contract tests, so it also needs a gap`);
      if (gaps === 0) counts.covered += 1;
      else if (gaps < lines.length) counts.partial += 1;
      else counts.gap += 1;
    }
  }

  const surfaces = path.join(directory, "surfaces.md");
  const rows = existsSync(surfaces) ? tableRows(readFileSync(surfaces, "utf8")) : [];
  if (rows.length === 0) errors.push("docs/ux/coverage/surfaces.md: no surfaces");
  for (const { cells, line } of rows) {
    counts.surfaces += 1;
    const where = `docs/ux/coverage/surfaces.md:${line}`;
    const file = code(cells[1] ?? "");
    if (!isFile(root, file)) errors.push(`${where}: the file "${file}" does not exist`);
    const ids = [...(cells[2] ?? "").matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    if (ids.length === 0) errors.push(`${where}: no flow reaches this surface`);
    for (const id of ids)
      if (!flows.has(id)) errors.push(`${where}: the flow "${id}" does not exist`);
  }
  return { counts, errors };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const { counts, errors } = auditUxCatalog(root);
  for (const error of errors) console.error(`ERROR ${error}`);
  console.log(
    `${counts.surfaces} surfaces, ${counts.flows} flows, ${counts.criteria} criteria: ${counts.covered} covered, ${counts.partial} partly covered, ${counts.gap} without a test`,
  );
  process.exit(errors.length > 0 ? 1 : 0);
}
