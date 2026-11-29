import { test, expect } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  fillWithBots,
  joinTable,
  openFamilyTable,
  openGameMenu,
  simulateOffline,
  simulateOnline,
  trackConsoleMessages,
} from "./helpers";

test.describe("UI Smoke Tests - AI Games", () => {
  test("Filling the empty seats with bots never takes the seat of the person at the table", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);

    const mine = page
      .locator('[data-testid="seat-pod"][data-seat-id="P1"]')
      .first();
    await expect(mine).toContainText("You");
    await expect(mine).not.toHaveAttribute("aria-label", /bot/);
    await expect(
      page.locator('[data-testid="seat-pod"][data-seat-id="P2"]').first()
    ).toHaveAttribute("aria-label", /bot/);

    assertNoConsoleErrors(consoleMessages);
  });

  test("AI move validation - AI makes moves", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);

    await expect(page.locator(".game-layout").first()).toBeVisible({
      timeout: 15000,
    });

    await openGameMenu(page);
    await page.getByRole("button", { name: "Game log", exact: true }).click();

    // Verify the game log dialog opened and has content
    const gameLogDialog = page.getByRole("dialog", { name: "Game log" });
    await expect(gameLogDialog).toBeVisible({ timeout: 5000 });
    const logText = await gameLogDialog.textContent();
    // Log should have some moves recorded
    expect(logText).toBeTruthy();
    expect(logText!.length).toBeGreaterThan(10);

    assertNoConsoleErrors(consoleMessages);
  });

  test("Game log shows no raw executed action rows", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);
    const playerTwoContext = await browser.newContext();
    const playerTwoPage = await playerTwoContext.newPage();
    const playerTwoConsoleMessages = trackConsoleMessages(playerTwoPage);

    try {
      const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });
      // The second player fills the table, which deals by itself.
      await joinTable(playerTwoPage, gameId, { seatId: "P2" });
      await expect(page.getByTestId("fill-with-bots")).toHaveCount(0);

      await expect(page.locator(".game-layout").first()).toBeVisible({
        timeout: 15000,
      });

      await openGameMenu(page);
      await page.getByRole("button", { name: "Game log", exact: true }).click();

      const gameLogDialog = page.getByRole("dialog", { name: "Game log" });
      await expect(gameLogDialog).toBeVisible();
      // A record of the game, not the engine's ids or whose turn it was.
      await expect(gameLogDialog.getByText(/start-game/)).toHaveCount(0);
      await expect(gameLogDialog.getByText(/'s turn\./)).toHaveCount(0);
      await expect(
        gameLogDialog.getByText(/Dealt \d+ cards to each player\./)
      ).toBeVisible();

      assertNoConsoleErrors(consoleMessages, [/ERR_INTERNET_DISCONNECTED/]);
      assertNoConsoleErrors(playerTwoConsoleMessages);
    } finally {
      await playerTwoContext.close();
    }
  });

  test("Disconnect during AI move recovers gracefully", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);

    await expect(page.locator(".game-layout").first()).toBeVisible({
      timeout: 15000,
    });

    // Ensure game state has loaded before simulating disconnect
    await expect(page.locator("[data-testid^='pile:']").first()).toBeVisible({
      timeout: 10000,
    });

    // Simulate network disconnect while AI might be thinking
    await simulateOffline(page, context);

    // Should show reconnecting overlay
    await expect(page.getByText(/Reconnecting/i).first()).toBeVisible({
      timeout: 10000,
    });

    // Reconnect
    await simulateOnline(page, context);

    // Should reconnect and game should still be visible
    await expect(page.locator(".game-layout").first()).toBeVisible({
      timeout: 15000,
    });

    // Game should still be functional — verify piles are rendered after reconnect
    await expect(page.locator("[data-testid^='pile:']").first()).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator(".game-layout").first()).toBeVisible();

    assertNoConsoleErrors(consoleMessages);
  });
});
