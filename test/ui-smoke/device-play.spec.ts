import { test, expect } from "@playwright/test";
import { assertNoConsoleErrors, trackConsoleMessages } from "./helpers";

/**
 * A build with a server, for someone who is not in the family: Play must run
 * the game against bots on the device, sending nothing of it to the server.
 */
test("not in the family, Play runs a game against bots on the device", async ({
  page,
}) => {
  const errors = trackConsoleMessages(page);
  const sentToServer: string[] = [];
  page.on("websocket", (socket) =>
    socket.on("framesent", (frame) => sentToServer.push(String(frame.payload)))
  );

  // A fresh guest, who has not joined the family.
  await page.goto("/");
  await expect(page.getByTestId("game-list")).toBeVisible({ timeout: 30000 });
  await page.getByTestId("game-tile:briscola").click();
  await expect(page.getByTestId("game-sheet")).not.toContainText("family");
  await page.getByTestId("play").click();

  await expect(page).toHaveURL(/\/briscola\/local-/, { timeout: 20000 });
  await expect(
    page.locator('[data-testid="pile:P1-hand"] [data-testid^="card:"]').first()
  ).toBeVisible({ timeout: 20000 });
  expect(sentToServer.filter((m) => /"udfPath":"games:/.test(m))).toEqual([]);
  assertNoConsoleErrors(errors);
});
