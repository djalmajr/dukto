import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type ViteDevServer, createServer } from "vite";
import solid from "vite-plugin-solid";
import { parseReleaseNotes } from "./release-notes";

function read(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

function plainText(parts: { kind: string; text: string }[]): string {
  return parts.map((part) => part.text).join("");
}

describe("parseReleaseNotes", () => {
  test("reads headings and caps levels above three at three", () => {
    // Mutation captured: dropping the level cap shows a fifth-level heading as level 5.
    expect(parseReleaseNotes("# One")).toEqual([
      { kind: "heading", level: 1, content: [{ kind: "text", text: "One" }] },
    ]);
    expect(parseReleaseNotes("## Two")[0]).toEqual({
      kind: "heading",
      level: 2,
      content: [{ kind: "text", text: "Two" }],
    });
    expect(parseReleaseNotes("### Three")[0]).toMatchObject({ kind: "heading", level: 3 });
    expect(parseReleaseNotes("##### Five")[0]).toMatchObject({ kind: "heading", level: 3 });
  });

  test("treats a seventh hash or a missing space as plain text", () => {
    // Mutation captured: accepting any number of hashes shows "####### deep" as a heading.
    expect(parseReleaseNotes("####### deep")).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "####### deep" }] },
    ]);
    expect(parseReleaseNotes("#nospace")).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "#nospace" }] },
    ]);
  });

  test("keeps a heading without text as an empty heading block", () => {
    expect(parseReleaseNotes("# ")).toEqual([{ kind: "heading", level: 1, content: [] }]);
  });

  test("reads - * and numbered markers as lists without leaving the marker in the text", () => {
    // Mutation captured: matching markers without removing them leaves "- one" as item text.
    expect(parseReleaseNotes("- one\n* two\n\n1. three")).toEqual([
      {
        kind: "list",
        ordered: false,
        items: [[{ kind: "text", text: "one" }], [{ kind: "text", text: "two" }]],
      },
      { kind: "list", ordered: true, items: [[{ kind: "text", text: "three" }]] },
    ]);
  });

  test("keeps consecutive numbered items in the same ordered list", () => {
    const blocks = parseReleaseNotes("1. first\n2. second");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: "list", ordered: true });
    if (blocks[0]?.kind === "list") {
      expect(blocks[0].items.map((item) => plainText(item))).toEqual(["first", "second"]);
    }
  });

  test("treats an indented marker as one more item of the same list", () => {
    // Mutation captured: requiring the marker at column zero renders "  - b" as continuation text.
    const blocks = parseReleaseNotes("- a\n  - b");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: "list", ordered: false });
    if (blocks[0]?.kind === "list") {
      expect(blocks[0].items.map((item) => plainText(item))).toEqual(["a", "b"]);
    }
  });

  test("joins a following line into the item or paragraph with one space", () => {
    // Mutation captured: starting a new paragraph for every line loses the joined sentence.
    expect(parseReleaseNotes("first line\nsecond line")).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "first line second line" }] },
    ]);
    const blocks = parseReleaseNotes("- item\ntail");
    expect(blocks).toHaveLength(1);
    if (blocks[0]?.kind === "list") {
      expect(blocks[0].items).toHaveLength(1);
      expect(plainText(blocks[0].items[0] ?? [])).toBe("item tail");
    }
  });

  test("turns a link into its label text without the address", () => {
    // Mutation captured: not matching links renders "[the docs](https://example.test)" verbatim.
    const blocks = parseReleaseNotes("read [the docs](https://example.test/x) today");
    expect(blocks).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "read the docs today" }] },
    ]);
  });

  test("shows no address of a link inside bold text or with parentheses in the address", () => {
    // Mutation captured: bold text kept as written, or an address that ends at the first ")".
    expect(parseReleaseNotes("**see [the docs](https://example.test/x)**")).toEqual([
      { kind: "paragraph", content: [{ kind: "strong", text: "see the docs" }] },
    ]);
    expect(parseReleaseNotes("[Dukto](https://example.test/a_(b)) is here")).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "Dukto is here" }] },
    ]);
  });

  test("keeps strong and code spans as parts", () => {
    // Mutation captured: without code spans the text loses the code kind and the two hyphens stay plain.
    expect(parseReleaseNotes("Fixed **crash** with `send --peer` now")).toEqual([
      {
        kind: "paragraph",
        content: [
          { kind: "text", text: "Fixed " },
          { kind: "strong", text: "crash" },
          { kind: "text", text: " with " },
          { kind: "code", text: "send --peer" },
          { kind: "text", text: " now" },
        ],
      },
    ]);
  });

  test("keeps an unclosed ** or backtick as written text", () => {
    // Mutation captured: matching to the last ** makes the unclosed one eat the rest of the line.
    expect(parseReleaseNotes("**a** and **b** dangling **")).toEqual([
      {
        kind: "paragraph",
        content: [
          { kind: "strong", text: "a" },
          { kind: "text", text: " and " },
          { kind: "strong", text: "b" },
          { kind: "text", text: " dangling **" },
        ],
      },
    ]);
    expect(parseReleaseNotes("cost `10")).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "cost `10" }] },
    ]);
  });

  test("keeps html, tables, and quotes as text", () => {
    // Mutation captured: trusting html would let <img> become markup instead of the text "<img...".
    expect(parseReleaseNotes("<img src=x onerror=alert(1)>")).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "<img src=x onerror=alert(1)>" }] },
    ]);
    expect(parseReleaseNotes("| a | b |")).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "| a | b |" }] },
    ]);
    expect(parseReleaseNotes("> quoted")).toEqual([
      { kind: "paragraph", content: [{ kind: "text", text: "> quoted" }] },
    ]);
  });

  test("reads crlf text exactly as lf text", () => {
    // Mutation captured: dropping the crlf normalization keeps "\r" inside the first line's text.
    expect(parseReleaseNotes("# A\r\n\r\n- x\r\ny")).toEqual(parseReleaseNotes("# A\n\n- x\ny"));
    const blocks = parseReleaseNotes("# A\r\n\r\n- x\r\ny");
    if (blocks[1]?.kind === "list") {
      expect(plainText(blocks[1].items[0] ?? [])).toBe("x y");
    }
  });

  test("returns no blocks for empty, space-only, and blank-line text", () => {
    expect(parseReleaseNotes("")).toEqual([]);
    expect(parseReleaseNotes("   ")).toEqual([]);
    expect(parseReleaseNotes("\n \n\t\n")).toEqual([]);
  });

  test("keeps an image and empty marks as they were written", () => {
    // Mutation captured: reading the label of an image, or an empty bold run or code span, loses text.
    for (const text of [
      "![logo](https://example.com/a.png)",
      "![logo](a_(b).png)",
      "a **** b",
      "a `` b",
      "```",
    ]) {
      expect(parseReleaseNotes(text)).toEqual([
        { kind: "paragraph", content: [{ kind: "text", text }] },
      ]);
    }
  });

  test("parses 100 KB of repeated marks in linear time without crashing", () => {
    // Mutation captured: a label or an address that may cross the next opening mark takes seconds.
    for (const filler of ["*", "`", "[", "![", "[x](", "**a "]) {
      const started = performance.now();
      const blocks = parseReleaseNotes(filler.repeat(Math.floor((100 * 1024) / filler.length)));
      const elapsed = performance.now() - started;
      expect(blocks).toHaveLength(1);
      expect(elapsed).toBeLessThan(500);
    }
  });
});

describe("ReleaseNotes component", () => {
  // Bun cannot compile the JSX of Solid, so Vite compiles the component and Solid draws it as HTML.
  let server: ViteDevServer;
  let draw: (text: string) => string;

  beforeAll(async () => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    server = await createServer({
      root,
      configFile: false,
      appType: "custom",
      logLevel: "error",
      plugins: [solid({ ssr: true, hot: false, dev: false })],
      resolve: { alias: { "~": `${root}src` } },
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    const { default: ReleaseNotes } = await server.ssrLoadModule(
      "/src/routes/-components/settings/release-notes.tsx",
    );
    const { renderToString } = await server.ssrLoadModule("solid-js/web");
    draw = (text) => renderToString(() => ReleaseNotes({ text })).replace(/ data-hk="[^"]*"/g, "");
  });

  afterAll(() => server?.close());

  test("draws every kind of block and of text with its element and its spacing", () => {
    // Mutation captured: another element or class for a block, or an item outside its list.
    expect(
      draw("## New\n\nA **bold** `send --peer` text\n\n- one\n- two\n\n1. first\n2. second"),
    ).toBe(
      [
        '<div class="break-words space-y-2">',
        '<h3 class="font-medium">New</h3>',
        '<p>A <strong>bold</strong> <code class="font-mono">send --peer</code> text</p>',
        '<ul class="list-disc space-y-1 pl-4"><li>one</li><li>two</li></ul>',
        '<ol class="list-decimal space-y-1 pl-4"><li>first</li><li>second</li></ol>',
        "</div>",
      ].join(""),
    );
  });

  test("shows markup of the network as text, in every place where text can be", () => {
    // Mutation captured: innerHTML in a paragraph, an item, a heading, bold text, or code.
    const hostile = "<img src=x onerror=alert(1)>";
    const html = draw(
      `# ${hostile}\n\n${hostile} **${hostile}** \`${hostile}\`\n\n- ${hostile}\n\n[go](javascript:alert(1))`,
    );
    expect(html.match(/&lt;img src=x onerror=alert\(1\)>/g)).toHaveLength(5);
    expect(html).not.toMatch(/<img|<a[\s>]|javascript:/);
  });

  test("follows the text when it changes", () => {
    // Mutation captured: reading the text once, outside the memo, freezes the first notes.
    const source = read("../routes/-components/settings/release-notes.tsx");
    expect(source).toContain("createMemo(() => parseReleaseNotes(props.text))");
    expect(source).toContain("<For each={blocks()}>");
  });
});

describe("update dialog wiring", () => {
  const source = read("../routes/-components/settings/update-available-dialog.tsx");

  test("replaces the raw paragraph with the formatted notes and keeps the fallback", () => {
    // Mutation captured: leaving the whitespace-pre-wrap paragraph keeps raw Markdown on screen.
    expect(source).toContain("<ReleaseNotes text={state.releaseNotes} />");
    expect(source).not.toContain("whitespace-pre-wrap");
    expect(source).toContain('t("updateNoReleaseNotes")');
    expect(source).toContain("when={state.releaseNotes}");
  });
});
