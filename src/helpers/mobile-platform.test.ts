import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { hasWindowButtonsAbovePage, trackKeyboardInset } from "./mobile-platform";

const globals = globalThis as Record<string, unknown>;
const original = { document: globals.document, window: globals.window };

afterEach(() => {
  globals.document = original.document;
  globals.window = original.window;
});

function mountPage(height: number) {
  const listeners: Record<string, () => void> = {};
  const properties: Record<string, string> = {};
  const scrolls: number[][] = [];
  const visualViewport = {
    addEventListener: (name: string, listener: () => void) => {
      listeners[name] = listener;
    },
    height,
  };
  globals.document = {
    activeElement: null,
    documentElement: {
      clientHeight: height,
      style: {
        setProperty: (name: string, value: string) => {
          properties[name] = value;
        },
      },
    },
  };
  // iOS reports the height left above the keyboard as `innerHeight`.
  globals.window = {
    get innerHeight() {
      return visualViewport.height;
    },
    scrollTo: (...position: number[]) => scrolls.push(position),
    visualViewport,
  };
  return {
    inset: () => properties["--keyboard-inset"],
    resize: (next: number) => {
      visualViewport.height = next;
      listeners.resize?.();
    },
    scrolls,
  };
}

describe("trackKeyboardInset", () => {
  test("publishes the height covered by the iOS keyboard and clears it afterwards", () => {
    const page = mountPage(874);
    trackKeyboardInset();

    // Mutation captured: measuring from innerHeight always yields 0 on iOS.
    page.resize(478);
    expect(page.inset()).toBe("396px");

    page.resize(874);
    expect(page.inset()).toBe("0px");
    // Mutation captured: iOS keeps the page scrolled after the keyboard hides.
    expect(page.scrolls.at(-1)).toEqual([0, 0]);
  });
});

test("the page covers the whole screen and does not zoom into focused fields", () => {
  const page = readFileSync(new URL("../../index.html", import.meta.url), "utf8");

  expect(page).toContain("viewport-fit=cover");
  expect(page).toContain("maximum-scale=1.0");
});

test("only macOS draws the buttons of the window above the page", () => {
  const above = (platform: string) => {
    globals.window = { __TAURI_OS_PLUGIN_INTERNALS__: { platform } };
    return hasWindowButtonsAbovePage();
  };
  expect(above("macos")).toBe(true);
  for (const other of ["windows", "linux", "android", "ios"]) expect(above(other)).toBe(false);
  // A preview in a browser has no Tauri.
  globals.window = {};
  expect(hasWindowButtonsAbovePage()).toBe(false);
});
