import { afterEach, beforeEach, expect, test } from "bun:test";
import { focusLastControl, rememberFocus, restoreFocus } from "./dialog-focus";

interface FakeElement {
  focusable: boolean;
  focus: () => void;
  hasAttribute: (name: string) => boolean;
  querySelectorAll: () => FakeElement[];
  tabIndex: number;
}

const originalDocument = globalThis.document;
let active: FakeElement;
let dialogs: FakeElement[];
let page: FakeElement;
let body: FakeElement;

function element(children: FakeElement[] = [], { sentinel = false, tabIndex = 0 } = {}) {
  const self: FakeElement = {
    focusable: true,
    // Like a browser, ignore the call on an element that is gone or disabled.
    focus: () => {
      if (self.focusable) active = self;
    },
    hasAttribute: (name) => sentinel && name === "data-focus-trap",
    querySelectorAll: () => children,
    tabIndex,
  };
  return self;
}

const dom = (fake: FakeElement) => fake as unknown as Element;

function open(dialog: FakeElement) {
  dialogs.push(dialog);
  rememberFocus(dom(dialog));
  dialog.focus();
}

function close(dialog: FakeElement) {
  dialogs = dialogs.filter((other) => other !== dialog);
  dialog.focusable = false;
  active = body;
  restoreFocus(dom(dialog));
}

beforeEach(() => {
  body = element();
  page = element();
  active = body;
  dialogs = [];
  globalThis.document = {
    get activeElement() {
      return active;
    },
    body,
    querySelector: () => page,
    querySelectorAll: () => dialogs,
  } as unknown as Document;
});

afterEach(() => {
  globalThis.document = originalDocument;
});

test("each dialog returns the focus to what had it before", () => {
  const [settingsButton, changeButton, settings, request] = Array.from({ length: 4 }, () =>
    element(),
  );
  settingsButton.focus();
  open(settings);
  changeButton.focus();
  open(request);

  close(request);
  expect(active).toBe(changeButton);
  close(settings);
  expect(active).toBe(settingsButton);
});

test("a disabled control gives way to the dialog below", () => {
  const [button, settings, update] = Array.from({ length: 3 }, () => element());
  open(settings);
  button.focus();
  open(update);
  button.focusable = false;

  close(update);
  expect(active).toBe(settings);
});

test("when the dialog below is gone too, the focus goes to what opened it", () => {
  const [settingsButton, changeButton, settings, request] = Array.from({ length: 4 }, () =>
    element(),
  );
  settingsButton.focus();
  open(settings);
  changeButton.focus();
  open(request);
  settings.focusable = false;
  changeButton.focusable = false;

  close(request);
  expect(active).toBe(settingsButton);
});

test("without a control to return to, the focus goes to the page", () => {
  const request = element();
  open(request);

  close(request);
  expect(active).toBe(page);
});

test("the last control is the last one that Tab can reach", () => {
  const last = element();
  const disabled = element();
  disabled.focusable = false;
  const children = [
    element(),
    last,
    element([], { tabIndex: -1 }),
    disabled,
    element([], { sentinel: true }),
  ];

  focusLastControl(dom(element(children)));
  expect(active).toBe(last);
});
