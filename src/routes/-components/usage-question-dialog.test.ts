import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import en from "../locales/en.json";

const source = readFileSync(new URL("./usage-question-dialog.tsx", import.meta.url), "utf8");

describe("usage question dialog", () => {
  test("every text that the dialog builds by name exists for the computer and the phone", () => {
    for (const layout of ["Desktop", "Touch"]) {
      const names = [`usageSharingWhy${layout}`, `usageSharingWhatSent${layout}`];
      for (const item of [1, 2, 3, 4, 5])
        names.push(`usageSharing${layout}Item${item}`, `usageSharing${layout}Reason${item}`);
      for (const name of names) expect(Object.keys(en)).toContain(name);
    }
  });

  test("has no close control and does not answer on an outside press or sheet drag", () => {
    expect(source).toContain("showCloseButton={false}");
    expect(source).toContain("onInteractOutside={(event: Event) => event.preventDefault()}");
  });

  test("Escape answers no, and both buttons are outlined and share the width", () => {
    const handler = source.slice(
      source.indexOf("onEscapeKeyDown"),
      source.indexOf("<DialogHeader"),
    );
    expect(handler).toContain("void answer(false)");
    const buttons = source.match(/<Button[^>]*>/g) ?? [];
    expect(buttons.filter((button) => button.includes('variant="outline"')).length).toBe(2);
    expect(buttons.filter((button) => button.includes('class="flex-1"')).length).toBe(2);
    expect(source.indexOf('t("usageSharingNo")')).toBeLessThan(
      source.indexOf('t("usageSharingShare")'),
    );
  });

  test("the header paragraph holds the why and the never, outside the scroll area", () => {
    const description = source.slice(
      source.indexOf("<DialogDescription"),
      source.indexOf("</DialogDescription>"),
    );
    expect(description).toContain("usageSharingWhy${layout}");
    expect(description).toContain("usageSharingNever");
    const section = source.slice(source.indexOf("<section"), source.indexOf("</section>"));
    expect(section).not.toContain("usageSharingNever");
  });

  test("uses one table for both sizes, with explicit roles for a screen reader", () => {
    expect(source).toContain("<table {...TABLE}");
    expect(source).toContain('const TABLE = { role: "table" } as const;');
    expect(source).toContain('const ROW = { role: "row" } as const;');
    expect(source).toContain('const CELL = { role: "cell" } as const;');
    expect(source).toContain('const COLUMNHEADER = { role: "columnheader" } as const;');
    expect(source).toContain('class="min-h-0 flex-1 overflow-y-auto"');
    expect(source).toContain("t(`usageSharingWhatSent${layout}`)");
    expect(source).toContain('t("usageSharingWhatFor")');
  });

  test("a failed save keeps the dialog with the operation message and the focus", () => {
    expect(source).toContain("setSaveFailed(true)");
    expect(source).toContain('t("operationFailed")');
    // Blocking a button with `disabled` takes the focus away from it.
    const footer = source.slice(source.indexOf("<DialogFooter"));
    expect(footer).not.toMatch(/(?<![\w-])disabled=/);
    expect(footer).toContain("aria-disabled={saving()}");
  });

  test("a second answer waits for the first one to be saved", () => {
    const answer = source.slice(source.indexOf("async function answer"));
    expect(answer.indexOf("if (saving()) return;")).toBeGreaterThan(0);
    expect(answer.indexOf("if (saving()) return;")).toBeLessThan(answer.indexOf("setSaving(true)"));
    expect(answer.indexOf("setSaving(true)")).toBeLessThan(answer.indexOf("await setUsageSharing"));
  });

  test("Back answers no through the history step", () => {
    const step = source.slice(
      source.indexOf("createHistoryStep"),
      source.indexOf("async function answer"),
    );
    expect(step).toContain("void answer(false)");
  });

  test("answers go through the reading-time guard and close in one place", () => {
    expect(source).toContain("createAnswerGuard()");
    expect(source).toContain("guard.show(performance.now())");
    const click = source.slice(source.indexOf("onClick:"), source.indexOf("const decline"));
    expect(click).toContain("guard.allows(event)");
    // Only the eligibility effect closes the dialog; `answer` never does.
    const answer = source.slice(
      source.indexOf("async function answer"),
      source.indexOf("createEffect"),
    );
    expect(answer).not.toContain("setOpen(false)");
    expect(answer).not.toContain("history.remove()");
  });

  test("the privacy link opens the policy and does not answer", () => {
    expect(source).toContain("openPrivacyPolicy(props.currentPlatform)");
    expect(source).toContain('t("usageSharingNoteLink")');
  });
});
