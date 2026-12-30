import { expect, test } from "bun:test";
import { usageQuestionEligible } from "./usage-question";

const ready = {
  ask: true,
  startupSettled: true,
  incomingRequest: false,
  updateDialog: false,
  routeDialog: false,
};

test("the question shows only when asked and the startup check settled", () => {
  expect(usageQuestionEligible(ready)).toBe(true);
  expect(usageQuestionEligible({ ...ready, ask: false })).toBe(false);
  expect(usageQuestionEligible({ ...ready, ask: undefined })).toBe(false);
  expect(usageQuestionEligible({ ...ready, startupSettled: false })).toBe(false);
});

test("a request, an update, or a route dialog comes before the question", () => {
  expect(usageQuestionEligible({ ...ready, incomingRequest: true })).toBe(false);
  expect(usageQuestionEligible({ ...ready, updateDialog: true })).toBe(false);
  expect(usageQuestionEligible({ ...ready, routeDialog: true })).toBe(false);
});
