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
  toggle.reset();
  expect(toggle.messageKey()).toBeNull();
});

/** A switch that the system blocks until `allow`. */
function blockedToggle() {
  const saves: boolean[] = [];
  let answer = "notificationsBlocked" as string | null;
  const toggle = createSettingToggle(async (enabled) => {
    saves.push(enabled);
    return answer;
  });
  return {
    saves,
    toggle,
    allow: () => {
      answer = null;
      return toggle.allowed();
    },
  };
}

test("the permission turns on the switch only after the person left to allow it", async () => {
  const left = blockedToggle();
  await left.toggle.change(true);
  expect(left.toggle.blocked()).toBe(true);
  await left.toggle.leaveToAllow(async () => {});
  expect(left.saves).toEqual([true]);
  await left.allow();
  expect(left.saves).toEqual([true, true]);
  expect(left.toggle.blocked()).toBe(false);
  // Once: a permission that goes away and returns finds nothing to do.
  await left.toggle.allowed();
  expect(left.saves).toHaveLength(2);

  const stayed = blockedToggle();
  await stayed.toggle.change(true);
  await stayed.allow();
  expect(stayed.saves).toEqual([true]);
});

test("either button serves every switch that the person tried, and no other", async () => {
  for (const pressed of [0, 1]) {
    for (const bothTried of [true, false]) {
      const switches = [blockedToggle(), blockedToggle()];
      const button = switches[pressed];
      const other = switches[1 - pressed];
      await button.toggle.change(true);
      if (bothTried) await other.toggle.change(true);
      await button.toggle.leaveToAllow(async () => {}, [other.toggle]);
      expect(other.toggle.blocked()).toBe(bothTried);
      await Promise.all(switches.map(({ allow }) => allow()));
      expect(button.saves).toEqual([true, true]);
      expect(other.saves).toEqual(bothTried ? [true, true] : []);
    }
  }
});

test("a screen that does not open leaves no switch waiting, and only its button shows it", async () => {
  const [button, other] = [blockedToggle(), blockedToggle()];
  await button.toggle.change(true);
  await other.toggle.change(true);
  await button.toggle.leaveToAllow(() => Promise.reject("no app"), [other.toggle]);
  expect(button.toggle.messageKey()).toBe("operationFailed");
  expect(other.toggle.messageKey()).toBe("notificationsBlocked");
  await Promise.all([button.allow(), other.allow()]);
  expect([button.saves, other.saves]).toEqual([[true], [true]]);
});

test("a reset forgets the change that waited, also while the system screen is opening", async () => {
  const closed = blockedToggle();
  await closed.toggle.change(true);
  await closed.toggle.leaveToAllow(async () => {});
  closed.toggle.reset();
  await closed.allow();
  expect(closed.saves).toEqual([true]);

  const opening = blockedToggle();
  await opening.toggle.change(true);
  const answer = deferred<void>();
  const leaving = opening.toggle.leaveToAllow(() => answer.promise);
  opening.toggle.reset();
  answer.reject("no app");
  await leaving;
  expect(opening.toggle.messageKey()).toBeNull();
  await opening.allow();
  expect(opening.saves).toEqual([true]);
});

test("a newer choice replaces the one that waited for the permission", async () => {
  const { allow, saves, toggle } = blockedToggle();
  await toggle.change(true);
  await toggle.leaveToAllow(async () => {});
  await toggle.change(false);
  await allow();
  expect(saves).toEqual([true, false]);
});

test("a person who returns before the system answers still gets the switch on", async () => {
  const { allow, saves, toggle } = blockedToggle();
  await toggle.change(true);
  const answer = deferred<void>();
  const leaving = toggle.leaveToAllow(() => answer.promise);
  await allow();
  answer.resolve();
  await leaving;
  expect(saves).toEqual([true, true]);
  expect(toggle.messageKey()).toBeNull();
});

test("a screen that does not open shows the failure, and the button stays for another try", async () => {
  const { allow, saves, toggle } = blockedToggle();
  await toggle.change(true);
  await toggle.leaveToAllow(() => Promise.reject("no app"));
  expect(toggle.messageKey()).toBe("operationFailed");
  expect(toggle.blocked()).toBe(true);
  await toggle.leaveToAllow(async () => {});
  expect(toggle.messageKey()).toBe("notificationsBlocked");
  await allow();
  expect(saves).toEqual([true, true]);
});
