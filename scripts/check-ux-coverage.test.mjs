import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditUxCatalog, declaredTests } from "./check-ux-coverage.mjs";

const FLOW = "docs/ux/flows/send/send-a-file.md";
const MAP = "docs/ux/coverage/send.md";
const SURFACES = "docs/ux/coverage/surfaces.md";
let base;
let root;

const write = (file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const replace = (file, from, to) => {
  const text = readFileSync(path.join(root, file), "utf8");
  expect(text).toContain(from);
  write(file, text.replace(from, to));
};
const errors = () => auditUxCatalog(root).errors;

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), "dukto-ux-audit-"));
  root = path.join(base, "repository");
  write("docs/ux/personas/sender.md", "---\nid: sender\n---\n");
  write(
    FLOW,
    "---\nid: send-a-file\npersona: sender\nplatforms: [macos, ios]\n---\n\n## Criteria\n\n- **C1** It is sent.\n- **C2** It is announced.\n- **C3** It looks right.\n",
  );
  write(
    MAP,
    [
      "# Send\n\n## send-a-file\n",
      "| Criterion | State | Layer | File | Test | Note |",
      "| --- | --- | --- | --- | --- | --- |",
      "| C1 | test | unit | `src/send.test.ts` | `sends one file` |  |",
      "| C1 | test | rust | `src/send.rs` | `sends_bytes` |  |",
      "| C2 | gap | e2e |  |  | Read the live region. |",
      "| C3 | test | contract | `src/send.test.ts` | `uses the token` |  |",
      "| C3 | gap | e2e |  |  | Measure the contrast. |",
      "",
    ].join("\n"),
  );
  write(
    SURFACES,
    "| Surface | Source | Flows |\n| --- | --- | --- |\n| Card | `src/send.rs` | `send-a-file` |\n",
  );
  write(
    "src/send.test.ts",
    'test("sends one file", () => {});\ndescribe("card", () => {\n\tit("uses the token", () => {});\n});\n',
  );
  write("src/send.rs", "#[cfg(test)]\nmod tests {\n    #[test]\n    fn sends_bytes() {}\n}\n");
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

test("a complete catalog has no errors and is counted by state", () => {
  expect(auditUxCatalog(root)).toEqual({
    counts: { flows: 1, criteria: 3, covered: 1, partial: 1, gap: 1, surfaces: 1 },
    errors: [],
  });
});

describe("tests named by the map", () => {
  test("a renamed test fails in both languages", () => {
    replace("src/send.test.ts", "sends one file", "sends two files");
    replace("src/send.rs", "sends_bytes", "sends_all_bytes");
    expect(errors()).toEqual([
      `${MAP}:7: the test "sends one file" does not exist in src/send.test.ts`,
      `${MAP}:8: the test "sends_bytes" does not exist in src/send.rs`,
    ]);
  });

  test("a missing file and a file outside the repository fail", () => {
    write("../send.rs", readFileSync(path.join(root, "src/send.rs"), "utf8"));
    replace(MAP, "`src/send.rs`", "`../send.rs`");
    replace(MAP, "`src/send.test.ts`", "`src/other.test.ts`");
    expect(errors()).toEqual([
      `${MAP}:7: the file "src/other.test.ts" does not exist`,
      `${MAP}:8: the file "../send.rs" does not exist`,
    ]);
  });

  test("a skipped or ignored test does not count", () => {
    replace("src/send.test.ts", 'test("sends', 'test.skip("sends');
    replace("src/send.rs", "#[test]", '#[test]\n    #[ignore = "needs a relay"]');
    expect(errors()).toEqual([
      `${MAP}:7: the test "sends one file" is skipped in src/send.test.ts`,
      `${MAP}:8: the test "sends_bytes" is skipped in src/send.rs`,
    ]);
  });

  test("a name that is used twice in the file is ambiguous", () => {
    replace("src/send.test.ts", "uses the token", "sends one file");
    replace(MAP, "`uses the token`", "`sends one file`");
    expect(errors()).toEqual([
      `${MAP}:7: the test name "sends one file" appears 2 times in src/send.test.ts`,
      `${MAP}:10: the test name "sends one file" appears 2 times in src/send.test.ts`,
    ]);
  });
});

describe("flows and criteria", () => {
  test("a flow that does not exist fails, and its criteria are missing", () => {
    replace(MAP, "## send-a-file", "## send-a-folder");
    const found = errors();
    expect(found).toContain(`${MAP}:3: the flow "send-a-folder" does not exist`);
    expect(found).toContain(`${FLOW}: C1 is not in the coverage map`);
  });

  test("a criterion must exist and must be in the map", () => {
    replace(MAP, "| C2 | gap", "| C9 | gap");
    expect(errors()).toEqual([
      `${MAP}:9: the criterion "C9" does not exist in "send-a-file"`,
      `${FLOW}: C2 is not in the coverage map`,
    ]);
  });

  test("contract tests alone do not cover a criterion", () => {
    replace(MAP, "| C3 | gap | e2e |  |  | Measure the contrast. |\n", "");
    expect(errors()).toEqual([`${FLOW}: C3 has only contract tests, so it also needs a gap`]);
  });

  test("a gap needs a known layer and a note", () => {
    replace(MAP, "| e2e |  |  | Read the live region. |", "| later |  |  |  |");
    expect(errors()).toEqual([
      `${MAP}:9: unknown gap layer "later"`,
      `${MAP}:9: the gap does not say what to check`,
    ]);
  });

  test("an unknown state or test layer fails", () => {
    replace(MAP, "| C1 | test | unit |", "| C1 | done | unit |");
    replace(MAP, "| C1 | test | rust |", "| C1 | test | manual |");
    expect(errors()).toEqual([
      `${MAP}:7: unknown state "done"`,
      `${MAP}:8: unknown test layer "manual"`,
    ]);
  });

  test("a repeated ID, a wrong file name and invalid fields fail", () => {
    write("docs/ux/flows/zoo/copy.md", readFileSync(path.join(root, FLOW), "utf8"));
    replace(FLOW, "persona: sender", "persona: nobody");
    replace(FLOW, "[macos, ios]", "[macos, beos]");
    replace(FLOW, "**C2**", "**C1**");
    expect(errors()).toEqual(
      expect.arrayContaining([
        `docs/ux/flows/zoo/copy.md: the file name is not "send-a-file"`,
        `docs/ux/flows/zoo/copy.md: the flow "send-a-file" already exists in ${FLOW}`,
        `${FLOW}: the persona "nobody" does not exist`,
        `${FLOW}: unknown platform "beos"`,
        `${FLOW}: repeated criterion`,
      ]),
    );
  });

  test("a flow without a valid ID or without criteria fails", () => {
    write("docs/ux/flows/zoo/bad.md", "---\nid: Bad Flow\n---\n");
    write(
      "docs/ux/flows/zoo/empty.md",
      "---\nid: empty\npersona: sender\nplatforms: [linux]\n---\n",
    );
    expect(errors()).toEqual([
      "docs/ux/flows/zoo/bad.md: missing or invalid id",
      "docs/ux/flows/zoo/empty.md: no criteria",
    ]);
  });

  test("a line of the map above every flow fails", () => {
    replace(MAP, "# Send\n", "# Send\n\n| C1 | gap | e2e |  |  | Lost. |\n");
    expect(errors()).toEqual([`${MAP}:3: the line is not below a flow`]);
  });

  test("an empty catalog is not a success", () => {
    rmSync(path.join(root, "docs"), { recursive: true });
    expect(errors()).toEqual([
      "docs/ux/flows: no flows",
      "docs/ux/coverage/surfaces.md: no surfaces",
    ]);
  });
});

test("a surface needs an existing file and an existing flow", () => {
  replace(SURFACES, "`src/send.rs` | `send-a-file`", "`src/gone.rs` | `gone`");
  expect(errors()).toEqual([
    `${SURFACES}:3: the file "src/gone.rs" does not exist`,
    `${SURFACES}:3: the flow "gone" does not exist`,
  ]);
  replace(SURFACES, "`gone`", "none");
  expect(errors()).toContain(`${SURFACES}:3: no flow reaches this surface`);
});

test("only declared tests are found, in every form the project uses", () => {
  const names = (file, source) => declaredTests(file, source).map((item) => item.name);
  expect(
    names(
      "a.test.ts",
      '// test("comment", f);\n/*\ntest("block", f);\n*/\nconst text = "test(\'text\')";\ntest(\n\t"next line",\n\tf,\n);\npropTest("property", p);\ntest("says \\"hi\\"", f);\n',
    ),
  ).toEqual(["next line", "property", 'says "hi"']);
  expect(
    names(
      "a.rs",
      'fn helper() {}\n// #[test]\nfn comment() {}\n#[tokio::test(flavor = "multi_thread")]\nasync fn runs() {}\n#[cfg(unix)]\n#[test]\n#[cfg(target_os = "macos")]\nfn mac() {}\n',
    ),
  ).toEqual(["runs", "mac"]);
  expect(declaredTests("a.rs", "#[ignore]\n#[test]\nfn later() {}\n")).toEqual([
    { name: "later", skipped: true },
  ]);
  expect(names("a.tear.ts", 'export default test({\n  id: "a model",\n});\n')).toEqual(["a model"]);
});

test("the command fails with the errors of the project it belongs to", () => {
  const script = fileURLToPath(new URL("./check-ux-coverage.mjs", import.meta.url));
  const copy = path.join(root, "scripts/check-ux-coverage.mjs");
  mkdirSync(path.dirname(copy));
  cpSync(script, copy);
  const run = () => spawnSync("node", [copy], { encoding: "utf8" });
  expect(run()).toMatchObject({
    status: 0,
    stdout: "1 surfaces, 1 flows, 3 criteria: 1 covered, 1 partly covered, 1 without a test\n",
  });
  replace("src/send.rs", "sends_bytes", "renamed");
  expect(run()).toMatchObject({
    status: 1,
    stderr: `ERROR ${MAP}:8: the test "sends_bytes" does not exist in src/send.rs\n`,
  });
});

test("the usage catalog of this repository is valid", () => {
  const { counts, errors } = auditUxCatalog(fileURLToPath(new URL("..", import.meta.url)));
  expect(errors).toEqual([]);
  expect(counts.flows).toBeGreaterThan(0);
});
