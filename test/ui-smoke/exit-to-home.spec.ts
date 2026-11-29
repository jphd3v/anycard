import { test, expect } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  exitGameViaMenu,
  openFamilyTable,
  trackConsoleMessages,
} from "./helpers";

test.describe("UI Smoke Tests - Exit to Home Flow", () => {
  test("Exit to home from a waiting table keeps the game", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

    await exitGameViaMenu(page);

    await expect(page.getByTestId("home")).toBeVisible();
    await expect(page.getByTestId("game-table")).toHaveCount(0);
    await expect(page.getByTestId(`continue:${gameId}`)).toBeVisible();

    assertNoConsoleErrors(consoleMessages);
  });
});
