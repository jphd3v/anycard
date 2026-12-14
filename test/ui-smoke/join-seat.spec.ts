import { test, expect, type Page } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  exitGameViaMenu,
  fillWithBots,
  openFamilyTable,
  openGame,
  openGameMenu,
  trackConsoleMessages,
} from "./helpers";

/**
 * Opens a table from Home as it is, without reloading the page, so state
 * left from the previous game would still be there.
 */
async function openTableFromHome(page: Page, rulesId: string, seed: string) {
  await openGame(page, rulesId);
  await page.getByText("Play a particular deal").click();
  await page.locator("#game-seed").fill(seed);
  await page.getByTestId("play").click();
  await expect(page.getByTestId("game-table")).toBeVisible({ timeout: 15000 });
}

test.describe("UI Smoke Tests - Join Seat Flow", () => {
  test("Open a table → fill with bots → back to Home", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);

    await exitGameViaMenu(page);
    await expect(page.getByTestId("home")).toBeVisible();

    assertNoConsoleErrors(consoleMessages);
  });

  test("Scoreboard state resets when switching to another game", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);

    await openGameMenu(page);
    await page.getByRole("button", { name: "Scores", exact: true }).click();
    const scoreboard = page.getByTestId("scores-sheet");
    await expect(scoreboard).toBeVisible();

    // Back walks each layer before leaving the table.
    await page.goBack();
    await expect(scoreboard).toHaveCount(0);
    await expect(page.getByTestId("game-menu")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("game-menu")).toHaveCount(0);
    await page.goBack();
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(page.getByTestId("game-table")).toHaveCount(0);

    await openTableFromHome(page, "durak", `${DEFAULT_SEED}-durak`);
    await fillWithBots(page);

    await expect(scoreboard).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages, [
      /Failed to load resource: the server responded with a status of 404 \(Not Found\)/i,
    ]);
  });
});
