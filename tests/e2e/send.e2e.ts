import { expect } from "e2e";
import { test } from "./fixtures.ts";

// A fresh page has no cards from the test before.
test.afterEach(async ({ app }) => {
  await app.clearState();
});

test("send-without-network: the card says when the other device goes silent and when it is back", async ({
  app,
  receiver,
  screen,
}) => {
  await app.open();
  await receiver.receive(400 * 1024 * 1024);
  const state = screen.getByRole("status");
  await expect(state).toHaveText("↑ Sending...", { timeout: 15_000 });

  receiver.pause();
  await expect(state).toHaveText("↑ No answer from the other device...", { timeout: 25_000 });

  receiver.resume();
  await expect(state).toHaveText("↑ Sending...", { timeout: 25_000 });
  await screen.getByRole("button", "Cancel transfer").tap();
  await expect(state).toBeHidden();
});
