import { test, expect } from "@playwright/test";
import {
  assertNoConsoleErrors,
  fillWithBots,
  openFamilyTable,
  trackConsoleMessages,
} from "./helpers";

test.describe("UI Smoke Tests - Winner Label", () => {
  test("Shithead shows loser label in meta", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, {
      rulesId: "shithead",
      seed: "shithead-winner-label",
    });
    await fillWithBots(page);

    await expect(page.locator(".game-layout").first()).toBeVisible({
      timeout: 15000,
    });

    await expect(page.getByTestId("meta:winner-label")).toHaveText("Loser");

    assertNoConsoleErrors(consoleMessages, [
      /Failed to load resource: the server responded with a status of 404/i,
    ]);
  });
});
