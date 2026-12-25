import { expect, test } from "bun:test";
import { createSettingToggle } from "./setting-toggle";

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

test("two quick clicks send one call, and the next click works after the answer", async () => {
  const calls: boolean[] = [];
  const answer = deferred<null>();
  const toggle = createSettingToggle((enabled) => {
    calls.push(enabled);
    return answer.promise;
  });
  const first = toggle.change(true);
  const second = toggle.change(false);
  expect(calls).toEqual([true]);
  expect(toggle.pending()).toBe(true);
  answer.resolve(null);
  await Promise.all([first, second]);
  expect(toggle.pending()).toBe(false);
  expect(toggle.messageKey()).toBeNull();
  await toggle.change(false);
  expect(calls).toEqual([true, false]);
});

test("a failed change enables the switch again and explains the failure", async () => {
  for (const [error, key] of [
    ["tray unavailable", "trayUnavailable"],
    [new Error("tray unavailable"), "trayUnavailable"],
    ["No space left on device", "operationFailed"],
    [undefined, "operationFailed"],
  ] as const) {
    const toggle = createSettingToggle(() => Promise.reject(error));
    await toggle.change(true);
    expect(toggle.messageKey()).toBe(key);
    expect(toggle.pending()).toBe(false);
  }
});

test("a new change removes the previous message", async () => {
  const answers = [Promise.reject("full"), deferred<null>().promise];
  const toggle = createSettingToggle(() => answers.shift() ?? Promise.resolve(null));
  await toggle.change(true);
  expect(toggle.messageKey()).toBe("operationFailed");
  void toggle.change(true);
  expect(toggle.messageKey()).toBeNull();
});

test("shows the message returned by a change that was saved", async () => {
  const toggle = createSettingToggle(async () => "notificationsBlocked");
  await toggle.change(true);
  expect(toggle.messageKey()).toBe("notificationsBlocked");
  toggle.clearMessage();
  expect(toggle.messageKey()).toBeNull();
});
