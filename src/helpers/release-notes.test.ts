import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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
    for (const text of ["![logo](https://example.com/a.png)", "a **** b", "a `` b", "```"]) {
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
  // Bun test cannot compile Solid JSX, so the component's shape is pinned here and the
  // browser fixture path is tests/ui; the parsed structure itself is proven above.
  const source = read("../routes/-components/settings/release-notes.tsx");

  test("draws every block kind with a real element", () => {
    // Mutation captured: reusing one element for every block loses the list and heading markup.
    expect(source).toContain('<h3 class="font-medium">');
    expect(source).toContain("<p>");
    expect(source).toContain('<ul class="list-disc space-y-1 pl-4">');
    expect(source).toContain('<ol class="list-decimal space-y-1 pl-4">');
    expect(source).toContain("<li>");
    expect(source).toContain("<strong>");
    expect(source).toContain('<code class="font-mono">');
    expect(source).not.toMatch(/<h1|<h2[^m]/);
  });

  test("passes network text only through text nodes, never through html", () => {
    // Mutation captured: rendering parts with innerHTML lets "<img...>" become real markup.
    expect(source).toContain("<strong>{part.text}</strong>");
    expect(source).not.toContain("innerHTML");
    expect(source).not.toMatch(/<a(\s|>)/);
  });

  test("keeps the layout contract of the dialog notes", () => {
    // Mutation captured: dropping the shared spacing classes changes the agreed rhythm.
    expect(source).toContain('class="break-words space-y-2"');
    expect(source).toContain("pl-4");
    expect(source).toContain("space-y-1");
    expect(source).not.toMatch(/class="[^"]*\b(text-\S+|leading-\S+)/);
  });

  test("has no state, no listener, and no timer, and follows the text property", () => {
    // Mutation captured: parsing once outside the memo freezes the notes on the first text.
    expect(source).toContain("createMemo(() => parseReleaseNotes(props.text))");
    expect(source).not.toContain("createSignal");
    expect(source).not.toContain("createEffect");
    expect(source).not.toContain("setTimeout");
    expect(source).not.toContain("setInterval");
    expect(source).not.toContain("addEventListener");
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
