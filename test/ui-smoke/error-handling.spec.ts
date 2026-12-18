import { test, expect } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  DEFAULT_RULES_ID,
  exitGameViaMenu,
  fillWithBots,
  gameIdOf,
  joinFamily,
  openFamilyTable,
  seedLocalStorage,
  trackConsoleMessages,
  waitForSettledTable,
} from "./helpers";

test.describe("UI Smoke Tests - Error Handling & Edge Cases", () => {
  test("A link to a game that does not exist shows an error", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await seedLocalStorage(page, {
      "toast-autoclose-enabled": false,
    });

    await page.goto("/");
    await joinFamily(page);
    await page.goto(`/${DEFAULT_RULES_ID}/notfound`);

    await expect(
      page.getByText(/not found|does not exist|invalid/i).first()
    ).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByTestId("game-table")).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages);
  });

  test("A table waiting for players does not deal and offers no start", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await seedLocalStorage(page, {
      "toast-autoclose-enabled": false,
    });

    await openFamilyTable(page, { seed: DEFAULT_SEED });

    await expect(page.getByTestId("turn-bar")).toContainText(
      "Waiting for 1 player"
    );
    await expect(page.getByTestId("start-game")).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages);
  });

  test("Navigating away from game clears game state", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);
    await page.locator(".game-layout").first().waitFor();

    await exitGameViaMenu(page);

    // Game state should be cleared (no stale UI)
    await expect(page.locator(".game-layout").first()).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages);
  });

  test("Direct URL navigation to game works without visiting Home", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

    // Someone else opens the game's address directly.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await otherPage.goto("/");
    await joinFamily(otherPage);
    await otherPage.goto(`/${DEFAULT_RULES_ID}/${gameId}`);

    // They sit down in its free seat, and the table deals.
    await expect(otherPage.getByTestId("game-table")).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByTestId("fill-with-bots")).toHaveCount(0);

    await other.close();
    assertNoConsoleErrors(consoleMessages, [/Failed to load lobby data/]);
  });

  test("Back at the game's address after leaving, the table is still there", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await seedLocalStorage(page, {
      "toast-autoclose-enabled": false,
    });

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });
    await exitGameViaMenu(page);

    await page.goto(`/${DEFAULT_RULES_ID}/${gameId}`);

    // The seat stays this player's: they are back at the table.
    await expect(page.getByTestId("game-table")).toBeVisible({
      timeout: 15000,
    });
    expect(gameIdOf(page)).toBe(gameId);

    assertNoConsoleErrors(consoleMessages, [
      /Failed to fetch active games/,
      /Failed to fetch/,
    ]);
  });

  test("Game seed is displayed in game menu", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);
    await page.locator(".game-layout").first().waitFor();
    await waitForSettledTable(page);

    const menuBtn = page.getByRole("button", { name: /Menu/i });
    await expect(menuBtn).toBeEnabled({ timeout: 10000 });
    await menuBtn.click();

    await page.getByText("Advanced options", { exact: true }).click();
    const seedButton = page.getByTestId("menu-value:Seed");
    await expect(seedButton).toBeVisible({ timeout: 10000 });
    await expect(seedButton).toContainText(DEFAULT_SEED, { ignoreCase: true });

    assertNoConsoleErrors(consoleMessages);
  });
});
