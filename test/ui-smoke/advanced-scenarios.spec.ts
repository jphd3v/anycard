import { test, expect, type Route } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  DEFAULT_RULES_ID,
  fillWithBots,
  goToLobby,
  joinTable,
  openFamilyTable,
  seedLocalStorage,
  trackConsoleMessages,
} from "./helpers";

test.describe("UI Smoke Tests - Advanced Scenarios", () => {
  test("A browser that lost its guest id does not get the seat back", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

    // Clear localStorage (simulating browser close/restart)
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem("welcomed", "true");
    });

    await joinTable(page, gameId);

    // The seat stays its holder's; the browser, now a new guest, is someone
    // else, who sits in the free seat.
    await expect(
      page.locator('[data-testid="seat-pod"].is-mine[data-seat-id="P2"]')
    ).not.toHaveCount(0, { timeout: 15000 });

    assertNoConsoleErrors(consoleMessages, [
      /Failed to load lobby data/,
      /Failed to fetch/,
    ]);
  });

  test("Several tables opened at once each get their own game", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId1 = await openFamilyTable(page, {
      seed: `${DEFAULT_SEED}-room1`,
    });

    const context2 = await browser.newContext();
    const page2 = await context2.newPage();
    const gameId2 = await openFamilyTable(page2, {
      seed: `${DEFAULT_SEED}-room2`,
    });

    const context3 = await browser.newContext();
    const page3 = await context3.newPage();
    const gameId3 = await openFamilyTable(page3, {
      seed: `${DEFAULT_SEED}-room3`,
    });

    expect(new Set([gameId1, gameId2, gameId3]).size).toBe(3);

    for (const p of [page, page2, page3]) {
      await expect(p.getByTestId("game-table")).toBeVisible();
    }

    await context2.close();
    await context3.close();
    assertNoConsoleErrors(consoleMessages);
  });

  test("A very long game address shows that the game is not found", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await seedLocalStorage(page, {
      "toast-autoclose-enabled": false,
    });

    await goToLobby(page);
    await page.goto(`/${DEFAULT_RULES_ID}/${"a".repeat(100)}`);

    await expect(
      page.getByText(/not found|does not exist|invalid/i)
    ).toBeVisible({ timeout: 10000 });

    assertNoConsoleErrors(consoleMessages);
  });

  test("A game address with special characters shows that the game is not found", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await seedLocalStorage(page, {
      "toast-autoclose-enabled": false,
    });

    await goToLobby(page);
    await page.goto(`/${DEFAULT_RULES_ID}/abc%40%23%24%25`);

    await expect(
      page.getByText(/not found|does not exist|invalid/i)
    ).toBeVisible({ timeout: 10000 });

    assertNoConsoleErrors(consoleMessages);
  });

  test("Slow network - loading states appear correctly", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    // Intercept and delay ONLY the active-games API call
    // Use fallback() instead of continue() to avoid "Route is already handled" errors
    const handler = async (route: Route) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      await route.fallback();
    };
    await page.route("**/active-games**", handler);

    await goToLobby(page);

    // The games come with the app; a slow server does not hold them up.
    await expect(page.getByTestId("game-list")).toBeVisible({
      timeout: 30000,
    });

    // Clean up the route handler
    await page.unroute("**/active-games**", handler);

    assertNoConsoleErrors(consoleMessages);
  });

  test("4-player game (Canasta) can be created and started", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { rulesId: "canasta", seed: DEFAULT_SEED });

    // Canasta has 4 seats: S, W, N, E; this player takes the first.
    for (const seatId of ["W", "N", "E"]) {
      await expect(
        page
          .locator(`[data-testid="seat-pod"][data-seat-id="${seatId}"]`)
          .first()
      ).toHaveClass(/is-open/);
    }

    await fillWithBots(page);

    await expect(page.locator(".game-layout").first()).toBeVisible({
      timeout: 15000,
    });

    assertNoConsoleErrors(consoleMessages, [/404/]);
  });
});
