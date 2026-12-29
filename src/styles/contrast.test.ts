import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./solid-ui.css", import.meta.url), "utf8");

/** The tokens of the first block that starts with this selector. */
function tokens(selector: string) {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf("}", start));
  return new Map(
    [...block.matchAll(/--([\w-]+): ([\d.]+) ([\d.]+)% ([\d.]+)%;/g)].map((match) => [
      match[1],
      match.slice(2, 5).map(Number),
    ]),
  );
}

function luminance([hue, saturation, lightness]: number[]) {
  const s = saturation / 100;
  const l = lightness / 100;
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
}

describe("small text is readable", () => {
  for (const [theme, selector] of [
    ["light", ":root"],
    ["dark", '[data-kb-theme="dark"]'],
  ]) {
    test.each([
      ["muted-foreground", "muted"],
      ["muted-foreground", "background"],
      ["muted-foreground", "card"],
      ["foreground", "background"],
      // The box of a transfer has the muted surface, and a collapsed card has its state on the card.
      ["foreground", "muted"],
      ["success-foreground", "muted"],
      ["success-foreground", "card"],
      ["error-foreground", "muted"],
      ["error-foreground", "card"],
    ])(`${theme}: %s on %s`, (text, surface) => {
      const values = tokens(selector);
      const [low, high] = [text, surface]
        .map((name) => luminance(values.get(name) as number[]))
        .sort((a, b) => a - b);
      expect((high + 0.05) / (low + 0.05)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
