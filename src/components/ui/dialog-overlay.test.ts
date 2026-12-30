import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const dialogSource = readFileSync(new URL("./dialog.tsx", import.meta.url), "utf8");
const settingsSource = readFileSync(
  new URL("../../routes/-components/settings/settings-modal.tsx", import.meta.url),
  "utf8",
);
const peerSource = readFileSync(
  new URL("../../routes/-components/peers/remote-peer-entry.tsx", import.meta.url),
  "utf8",
);
const updateSource = readFileSync(
  new URL("../../routes/-components/settings/update-available-dialog.tsx", import.meta.url),
  "utf8",
);
const incomingSource = readFileSync(
  new URL("../../routes/-components/transfers/incoming-request.tsx", import.meta.url),
  "utf8",
);

const usageSource = readFileSync(
  new URL("../../routes/-components/usage-question-dialog.tsx", import.meta.url),
  "utf8",
);
const entrySource = readFileSync(new URL("../../index.tsx", import.meta.url), "utf8");
const rootSource = readFileSync(new URL("../../routes/__root.tsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../../styles/index.css", import.meta.url), "utf8");

test("Settings and peer dialogs share the same dark overlay", () => {
  // Mutation captured: returning the shared overlay to bg-background/60 makes peer dialogs light again.
  expect(dialogSource).toContain("bg-black/40 backdrop-blur-[1px]");
  expect(dialogSource).not.toContain("overlayClass");
  expect(settingsSource).not.toContain("overlayClass");
  expect(peerSource).not.toContain("overlayClass");
});

test("every dialog uses the shared radius and content padding", () => {
  // Mutation captured: a breakpoint-only radius or per-dialog padding makes the modal surfaces diverge.
  expect(dialogSource).toContain("rounded-xl border bg-background p-5");
  expect(dialogSource).not.toContain("sm:rounded-xl");
  for (const source of [settingsSource, peerSource, updateSource, incomingSource]) {
    const dialogClass = source.match(/<DialogContent[\s\S]*?class="([^"]+)"/)?.[1];
    expect(dialogClass).toBeDefined();
    expect(dialogClass).not.toMatch(/(?:^|\s)(?:[a-z]+:)?(?:rounded(?:-[\w-]+)?|p-\d+)(?:\s|$)/);
  }
});

test("on macOS, every dialog stays below the title bar, where the system draws its buttons", () => {
  // Only the screen test on a Mac measures the dialog. This one keeps its parts together on CI.
  expect(entrySource).toMatch(
    /if \(hasWindowButtonsAbovePage\(\)\) \{\s*document\.documentElement\.setAttribute\("data-window-buttons", ""\);/,
  );
  const titleBar = rootSource.match(/app-drag-region[^"]*? h-\[calc\((\d+px)\+/)?.[1];
  expect(titleBar).toBe("45px");
  expect(styles).toMatch(/:root \{[^}]*--dialog-top: 0px;/);
  expect(styles.match(/:root\[data-window-buttons\] \{\s*--dialog-top: (\w+);\s*\}/)?.[1]).toBe(
    titleBar,
  );
  expect(dialogSource).toContain(
    "fixed left-1/2 top-[calc(50%+var(--dialog-top)/2)] max-h-[calc(100dvh-var(--dialog-top)-2rem)] -translate-x-1/2 -translate-y-1/2",
  );
  // A dialog with its own position or height must also leave the title bar free.
  for (const source of [settingsSource, peerSource, updateSource, incomingSource, usageSource]) {
    const content = source.match(/<DialogContent[\s\S]*?\n\s*>|<DialogContent[^\n]*>/)?.[0];
    expect(content).toBeDefined();
    for (const own of content?.match(/(?<![\w:-])(?:top|max-h)-[^\s"]+/g) ?? []) {
      expect(own).toContain("var(--dialog-top)");
    }
  }
});
