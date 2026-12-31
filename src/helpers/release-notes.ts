export type InlinePart =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "code"; text: string };

export type ReleaseNotesBlock =
  | { kind: "heading"; level: 1 | 2 | 3; content: InlinePart[] }
  | { kind: "paragraph"; content: InlinePart[] }
  | { kind: "list"; ordered: boolean; items: InlinePart[][] };

const HEADING_LINE = /^(#{1,6}) (.*)$/;
const LIST_MARKER_LINE = /^(?:([-*])|(\d+)\.) (.*)$/;
const INDENT = /^\s/;
// One pass over the text: an image, which stays as written, a link, a code span,
// a strong run, or special characters that stay plain text. A label stops at the
// next "[", and an address holds at most one level of parentheses, so an unclosed
// one is never read to the end of the text again and again.
const INLINE_TOKEN =
  /!\[[^[\]]*\]\((?:[^()]|\([^()]*\))*\)|\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)|`([^`]+)`|`{2,}|\*\*(.+?)\*\*|[`*[\]]/g;
const LINK = /(!?)\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;

/** The label of each link, without its address. An image stays as written. */
const withoutAddresses = (text: string) =>
  text.replace(LINK, (written, image: string, label: string) => (image ? written : label));

function parseInline(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  let plain = "";
  let consumed = 0;
  const flush = () => {
    if (plain) {
      parts.push({ kind: "text", text: plain });
      plain = "";
    }
  };
  for (const match of text.matchAll(INLINE_TOKEN)) {
    if (match.index > consumed) plain += text.slice(consumed, match.index);
    consumed = match.index + match[0].length;
    if (match[1] !== undefined) plain += match[1];
    else if (match[2] !== undefined) {
      flush();
      parts.push({ kind: "code", text: match[2] });
    } else if (match[3] !== undefined) {
      flush();
      parts.push({ kind: "strong", text: withoutAddresses(match[3]) });
    } else plain += match[0];
  }
  plain += text.slice(consumed);
  flush();
  return parts;
}

interface OpenList {
  ordered: boolean;
  items: string[][];
}

/**
 * Splits release-note Markdown into the small subset the update dialog shows.
 * Pure and linear in the text length; anything outside the subset (HTML tags,
 * tables, images, quotes, nested lists) stays as the text that was written.
 */
export function parseReleaseNotes(text: string): ReleaseNotesBlock[] {
  const blocks: ReleaseNotesBlock[] = [];
  let paragraph: string[] | null = null;
  let list: OpenList | null = null;
  const closeParagraph = () => {
    if (paragraph) {
      blocks.push({ kind: "paragraph", content: parseInline(paragraph.join(" ")) });
      paragraph = null;
    }
  };
  const closeList = () => {
    if (list) {
      blocks.push({
        kind: "list",
        ordered: list.ordered,
        items: list.items.map((item) => parseInline(item.join(" "))),
      });
      list = null;
    }
  };
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (line.trim() === "") {
      closeParagraph();
      closeList();
      continue;
    }
    const heading = HEADING_LINE.exec(line);
    if (heading) {
      closeParagraph();
      closeList();
      blocks.push({
        kind: "heading",
        level: Math.min(heading[1].length, 3) as 1 | 2 | 3,
        content: parseInline(heading[2]),
      });
      continue;
    }
    const marker = LIST_MARKER_LINE.exec(line);
    if (marker) {
      closeParagraph();
      const ordered = marker[2] !== undefined;
      if (list && list.ordered === ordered) list.items.push([marker[3]]);
      else {
        closeList();
        list = { ordered, items: [[marker[3]]] };
      }
      continue;
    }
    if (list && INDENT.test(line)) {
      const indented = LIST_MARKER_LINE.exec(line.trim());
      if (indented) {
        list.items.push([indented[3]]);
        continue;
      }
    }
    if (paragraph) paragraph.push(line);
    else if (list) list.items[list.items.length - 1].push(line);
    else paragraph = [line];
  }
  closeParagraph();
  closeList();
  return blocks;
}
