import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect } from "e2e";
import {
  answer,
  expectRejected,
  expectSent,
  failNextAnswer,
  readDescription,
  startFakeReceive,
  test,
  waitToAnswer,
  watchRequests,
} from "./fixtures.ts";

// A fresh page has no cards from the test before.
test.afterEach(async ({ app }) => {
  await app.clearState();
});

test("accept-a-transfer: the file is saved only after Accept", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const before = readdirSync(destination);
  const name = `${randomUUID()}.bin`;
  const content = randomBytes(300 * 1024);

  const sending = send(name, content);
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toBeVisible({ timeout: 15_000 });
  await expect(request.getByText("1 item · 300.0 KB")).toBeVisible();
  await expect(request.getByText("Test sender")).toBeVisible();
  expect(readdirSync(destination)).toEqual(before);

  await answer(tauri, request, "Accept");

  await expect(request).toBeHidden();
  await expect(screen.getByText("Received", { exact: false })).toBeVisible({ timeout: 15_000 });
  await expectSent(sending);
  expect(readdirSync(destination).sort()).toEqual([...before, name].sort());
  expect(readFileSync(path.join(destination, name)).equals(content)).toBe(true);
});

test("accept-a-transfer: Escape and a click outside do not answer the request", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const name = `${randomUUID()}.bin`;
  const content = randomBytes(300 * 1024);
  const sending = send(name, content);
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toBeVisible({ timeout: 15_000 });

  await request.press("Escape");
  // The engine only taps elements that have a role or a text, and the backdrop has none.
  const outside = await tauri.evalJs(`(() => {
    const at = { bubbles: true, cancelable: true, clientX: 20, clientY: window.innerHeight - 20 };
    const target = document.elementFromPoint(at.clientX, at.clientY);
    target.dispatchEvent(new PointerEvent("pointerdown", at));
    target.dispatchEvent(new MouseEvent("mousedown", at));
    target.dispatchEvent(new PointerEvent("pointerup", at));
    target.dispatchEvent(new MouseEvent("mouseup", at));
    target.dispatchEvent(new MouseEvent("click", at));
    return target.closest("[role=dialog]") === null;
  })()`);
  expect(outside).toBe(true);

  // An answer already given would win over this one.
  await answer(tauri, request, "Accept");
  await expect(request).toBeHidden();
  await expectSent(sending);
  expect(readFileSync(path.join(destination, name)).equals(content)).toBe(true);
});

test("accept-a-transfer: an answer that cannot be delivered keeps the request and shows a message", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const before = readdirSync(destination);
  const name = `${randomUUID()}.bin`;
  const content = randomBytes(300 * 1024);
  const sending = send(name, content);
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toBeVisible({ timeout: 15_000 });
  await failNextAnswer(tauri);

  await answer(tauri, request, "Accept");

  await expect(request.getByRole("alert")).toContainText("Connection lost.");
  expect(readdirSync(destination)).toEqual(before);

  await answer(tauri, request, "Accept");
  await expect(request).toBeHidden();
  await expectSent(sending);
  expect(readFileSync(path.join(destination, name)).equals(content)).toBe(true);
});

test("reject-a-transfer: Reject saves nothing and tells the sender", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const before = readdirSync(destination);

  const sending = send(`${randomUUID()}.bin`, randomBytes(300 * 1024));
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toBeVisible({ timeout: 15_000 });
  await answer(tauri, request, "Reject");

  await expect(request).toBeHidden();
  await expectRejected(sending);
  expect(readdirSync(destination)).toEqual(before);
  await expect(screen.getByText("Received", { exact: false })).toHaveCount(0);
});

test("answer-several-requests: each file follows the answer given to its own request", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const before = readdirSync(destination);
  const accepted = { name: `${randomUUID()}.bin`, content: randomBytes(300 * 1024) };
  const requests = await watchRequests(tauri);
  const request = screen.getByRole("dialog", "Incoming transfer");

  const first = send(`${randomUUID()}.bin`, randomBytes(200 * 1024), { from: "First sender" });
  await expect(request.getByText("First sender")).toBeVisible({ timeout: 15_000 });
  const second = send(accepted.name, accepted.content, { from: "Second sender" });
  await expect.poll(requests, { timeout: 15_000 }).toEqual(["First sender", "Second sender"]);

  await expect(request).toHaveCount(1);
  await expect(request.getByText("First sender")).toBeVisible();
  await answer(tauri, request, "Reject");
  await expect(request.getByText("Second sender")).toBeVisible();
  await expect(request.getByText("1 item · 300.0 KB")).toBeVisible();
  await expectRejected(first);
  expect(readdirSync(destination)).toEqual(before);
  await answer(tauri, request, "Accept");

  await expect(request).toBeHidden();
  await expectSent(second);
  expect(readdirSync(destination).sort()).toEqual([...before, accepted.name].sort());
  expect(readFileSync(path.join(destination, accepted.name)).equals(accepted.content)).toBe(true);
});

test("answer-several-requests: a repeated Enter does not answer the next request", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const before = readdirSync(destination);
  const requests = await watchRequests(tauri);
  const request = screen.getByRole("dialog", "Incoming transfer");
  const name = `${randomUUID()}.bin`;
  const first = send(name, randomBytes(200 * 1024), { from: "First sender" });
  await expect(request.getByText("First sender")).toBeVisible({ timeout: 15_000 });
  const second = send(`${randomUUID()}.bin`, randomBytes(300 * 1024), { from: "Second sender" });
  await expect.poll(requests, { timeout: 15_000 }).toEqual(["First sender", "Second sender"]);

  await answer(tauri, request, "Accept", "Enter");
  await expect(request.getByText("Second sender")).toBeVisible();
  await expect(request).toBeFocused();
  const description = await readDescription(tauri);
  expect(description).toContain("Second sender");
  expect(description).toContain("1 item · 300.0 KB");
  await request.press("Enter");

  // An answer already given would win over this one.
  await answer(tauri, request, "Reject");
  await expect(request).toBeHidden();
  await expectSent(first);
  await expectRejected(second);
  expect(readdirSync(destination).sort()).toEqual([...before, name].sort());
});

test("answer-several-requests: the second half of a double click does not answer the next request", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const before = readdirSync(destination);
  const requests = await watchRequests(tauri);
  const request = screen.getByRole("dialog", "Incoming transfer");
  const name = `${randomUUID()}.bin`;
  const first = send(name, randomBytes(200 * 1024), { from: "First sender" });
  await expect(request.getByText("First sender")).toBeVisible({ timeout: 15_000 });
  const second = send(`${randomUUID()}.bin`, randomBytes(300 * 1024), { from: "Second sender" });
  await expect.poll(requests, { timeout: 15_000 }).toEqual(["First sender", "Second sender"]);

  await waitToAnswer(tauri);
  // Two taps of the engine can be too far apart, so the page clicks as soon as the button works.
  await tauri.evalJs(`(() => {
    const dialog = document.querySelector("[role=dialog]");
    const accept = [...dialog.querySelectorAll("button")].find((b) => b.innerText === "Accept");
    new MutationObserver((_, observer) => {
      if (accept.disabled || !dialog.innerText.includes("Second sender")) return;
      observer.disconnect();
      accept.click();
      window.e2eClickedAgain = accept.isConnected;
    }).observe(dialog, { attributes: true, characterData: true, childList: true, subtree: true });
    accept.click();
    return true;
  })()`);
  await expect.poll(() => tauri.evalJs("window.e2eClickedAgain ?? false")).toBe(true);
  await expect(request.getByText("Second sender")).toBeVisible();
  await expect(request).toBeFocused();

  // An answer already given would win over this one.
  await answer(tauri, request, "Reject");
  await expect(request).toBeHidden();
  await expectSent(first);
  await expectRejected(second);
  expect(readdirSync(destination).sort()).toEqual([...before, name].sort());
});

test("answer-several-requests: a press that starts on one request does not answer the next, however late the release is", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const before = readdirSync(destination);
  const requests = await watchRequests(tauri);
  const request = screen.getByRole("dialog", "Incoming transfer");
  const first = send(`${randomUUID()}.bin`, randomBytes(200 * 1024), { from: "First sender" });
  await expect(request.getByText("First sender")).toBeVisible({ timeout: 15_000 });
  const second = send(`${randomUUID()}.bin`, randomBytes(300 * 1024), { from: "Second sender" });
  await expect.poll(requests, { timeout: 15_000 }).toEqual(["First sender", "Second sender"]);
  await waitToAnswer(tauri);

  // The engine has no separate press and release, so the page creates the events of a mouse.
  await tauri.evalJs(`(() => {
    const buttons = [...document.querySelectorAll("[role=dialog] button")];
    const accept = buttons.find((button) => button.innerText === "Accept");
    const mouse = { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, pointerType: "mouse" };
    accept.dispatchEvent(new PointerEvent("pointerdown", mouse));
    accept.dispatchEvent(new MouseEvent("mousedown", { ...mouse, detail: 1 }));
    window.e2eRelease = () => {
      accept.dispatchEvent(new PointerEvent("pointerup", mouse));
      accept.dispatchEvent(new MouseEvent("mouseup", { ...mouse, detail: 1 }));
      accept.dispatchEvent(new PointerEvent("click", { ...mouse, detail: 1 }));
      return accept.isConnected;
    };
    return true;
  })()`);
  // The first request leaves with the button down, as after an answer on its notification.
  const transferId = await tauri.evalJs("window.e2eRequestIds[0]");
  await tauri.invoke("respond_transfer", { transferId, accepted: false });
  await expect(request.getByText("Second sender")).toBeVisible();
  await waitToAnswer(tauri);
  expect(await tauri.evalJs("window.e2eRelease()")).toBe(true);
  await expect(request.getByText("Second sender")).toBeVisible();

  // An answer already given would win over this one.
  await answer(tauri, request, "Reject");
  await expect(request).toBeHidden();
  await expectRejected(first);
  await expectRejected(second);
  expect(readdirSync(destination)).toEqual(before);
});

test(
  "let-a-request-expire: the request leaves after 60 seconds and the next one works",
  {
    timeout: 150_000,
  },
  async ({ app, destination, screen, send, tauri }) => {
    await app.open();
    const before = readdirSync(destination);
    const expired = send(`${randomUUID()}.bin`, randomBytes(300 * 1024), { timeout: 75 });
    const request = screen.getByRole("dialog", "Incoming transfer");
    await expect(request).toBeVisible({ timeout: 15_000 });
    const waitingSince = Date.now();
    // The page notes when the dialog leaves, so the test does not have to read it for a minute.
    await tauri.evalJs(`(() => {
      const dialog = document.querySelector("[role=dialog]");
      const shownAt = performance.now();
      new MutationObserver((_, observer) => {
        if (dialog.isConnected) return;
        observer.disconnect();
        window.e2eSecondsShown = (performance.now() - shownAt) / 1000;
      }).observe(document.body, { childList: true, subtree: true });
      return true;
    })()`);

    await expectRejected(expired);
    // The request was on the screen a moment after it arrived.
    const secondsWaited = (Date.now() - waitingSince) / 1000;
    expect(secondsWaited).toBeGreaterThan(55);
    expect(secondsWaited).toBeLessThan(65);
    // On a busy computer, a page in the background can stop answering for some seconds after a
    // minute. The engine fails on the first slow read, so wait here for the page to answer.
    const secondsShown = () => tauri.evalJs("window.e2eSecondsShown ?? 0").catch(() => 0);
    await expect.poll(secondsShown, { timeout: 30_000 }).toBeGreaterThan(55);
    await expect(request).toBeHidden();
    expect(readdirSync(destination)).toEqual(before);

    const name = `${randomUUID()}.bin`;
    const content = randomBytes(300 * 1024);
    const sending = send(name, content);
    await expect(request).toBeVisible({ timeout: 15_000 });
    await answer(tauri, request, "Accept");
    await expectSent(sending);
    expect(readdirSync(destination).sort()).toEqual([...before, name].sort());
    expect(readFileSync(path.join(destination, name)).equals(content)).toBe(true);
  },
);

test("keep-both-files-with-the-same-name: the card shows the name that the file was saved with", async ({
  app,
  destination,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const id = randomUUID();
  const first = randomBytes(1024);
  const second = randomBytes(2048);
  const request = screen.getByRole("dialog", "Incoming transfer");
  for (const [content, saved] of [
    [first, `${id}.bin`],
    [second, `${id} (1).bin`],
  ] as const) {
    const sending = send(`${id}.bin`, content);
    await expect(request).toBeVisible({ timeout: 15_000 });
    await answer(tauri, request, "Accept");
    await expectSent(sending);
    // The text of the card, because the progress bar has the same name.
    await expect(screen.getByText(saved, { exact: true }).first()).toBeVisible();
    expect(readFileSync(path.join(destination, saved)).equals(content)).toBe(true);
  }
});

test("accept-a-transfer: a long name of the sender is shown whole", async ({
  app,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const from = "W".repeat(64); // The longest name, with the widest letter.
  const sending = send(`${randomUUID()}.bin`, randomBytes(1024), { from });
  const request = screen.getByRole("dialog", "Incoming transfer");
  await expect(request).toBeVisible({ timeout: 15_000 });

  const hidden = await tauri.evalJs(`(() => {
    const name = document.querySelector("[role=dialog] p[title]");
    return {
      text: name.innerText,
      title: name.title,
      width: name.scrollWidth - name.clientWidth,
      height: name.scrollHeight - name.clientHeight,
    };
  })()`);
  expect(hidden).toEqual({ text: from, title: from, width: 0, height: 0 });

  await answer(tauri, request, "Reject");
  await expectRejected(sending);
});

test("stop-or-lose-a-receive: the speed leaves when the bytes stop coming", async ({
  app,
  screen,
  tauri,
}) => {
  await app.open();
  const transfer = await startFakeReceive(tauri);
  await transfer.progress(1_000_000);
  const speed = screen.getByText("2.0 MB/s", { exact: false });
  await expect(speed).toBeVisible();

  await expect(speed).toBeHidden({ timeout: 10_000 });
  await expect(screen.getByText("Receiving...", { exact: false })).toBeVisible();

  await transfer.progress(2_000_000);
  await expect(speed).toBeVisible();
});

test("stop-or-lose-a-receive: the card says when the other device goes silent and when it is back", async ({
  app,
  screen,
  send,
  tauri,
}) => {
  await app.open();
  const sending = send(`${randomUUID()}.bin`, Buffer.alloc(400 * 1024 * 1024));
  await answer(tauri, screen.getByRole("dialog", "Incoming transfer"), "Accept");
  const state = screen.getByRole("status");
  await expect(state).toHaveText("↓ Receiving...");

  sending.pause();
  await expect(state).toHaveText("↓ No answer from the other device...", { timeout: 25_000 });

  sending.resume();
  await expect(state).toHaveText("↓ Receiving...", { timeout: 25_000 });
  await screen.getByRole("button", "Cancel transfer").tap();
  await sending.result;
});
