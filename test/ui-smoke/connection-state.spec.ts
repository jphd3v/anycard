import { test, expect, type Page } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  DEFAULT_RULES_ID,
  exitGameViaMenu,
  fillWithBots,
  gameIdOf,
  joinFamily,
  joinTable,
  goToLobby,
  openFamilyTable,
  openGame,
  seedLocalStorage,
  simulateOffline,
  simulateOnline,
  trackConsoleMessages,
} from "./helpers";

const table = (page: Page) => page.getByTestId("game-table");
const reconnecting = (page: Page) => page.getByText(/Reconnecting/i).first();
const serverStatus = (page: Page) => page.getByTestId("server-status");
/** Seated at a table that still waits for the other player. */
const stillWaiting = (page: Page) => page.getByTestId("fill-with-bots");

test.describe("UI Smoke Tests - Connection State Management", () => {
  test("Browser refresh preserves seat", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });
    await expect(stillWaiting(page)).toBeVisible();

    await page.reload();

    // Back at the same table, in the same seat.
    await expect(table(page)).toBeVisible({ timeout: 15000 });
    await expect(stillWaiting(page)).toBeVisible();
    expect(gameIdOf(page)).toBe(gameId);

    assertNoConsoleErrors(consoleMessages);
  });

  test("Browser refresh during game preserves seat and game state", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);
    await page.locator(".game-layout").first().waitFor();

    await page.reload();

    await expect(page.locator(".game-layout").first()).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByTestId("seat-pod").first()).toBeVisible();

    assertNoConsoleErrors(consoleMessages);
  });

  test("Network disconnect shows reconnecting overlay", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });

    await simulateOffline(page, context);

    await expect(reconnecting(page)).toBeVisible({ timeout: 10000 });
    // Still at the table underneath, not sent Home.
    await expect(table(page)).toBeVisible();

    assertNoConsoleErrors(consoleMessages, [/ERR_INTERNET_DISCONNECTED/]);
  });

  test("Network reconnect restores connection and preserves seat", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });

    await simulateOffline(page, context);
    await expect(reconnecting(page)).toBeVisible({ timeout: 10000 });

    await simulateOnline(page, context);
    await expect(reconnecting(page)).toHaveCount(0, { timeout: 15000 });

    await expect(table(page)).toBeVisible();
    await expect(stillWaiting(page)).toBeVisible();

    assertNoConsoleErrors(consoleMessages, [/ERR_INTERNET_DISCONNECTED/]);
  });

  test("Network disconnect during game preserves game state on reconnect", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);
    await page.locator(".game-layout").first().waitFor();

    await simulateOffline(page, context);
    await expect(reconnecting(page)).toBeVisible({ timeout: 10000 });

    await simulateOnline(page, context);
    await expect(reconnecting(page)).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator(".game-layout").first()).toBeVisible();

    assertNoConsoleErrors(consoleMessages, [/ERR_INTERNET_DISCONNECTED/]);
  });

  test("Game not found (404) shows error screen, not stale UI", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await page.goto("/");
    await joinFamily(page);
    await page.goto(`/${DEFAULT_RULES_ID}/NOTEXIST`);

    await expect(page.getByTestId("game-not-found")).toBeVisible({
      timeout: 15000,
    });

    await expect(reconnecting(page)).not.toBeVisible();
    await expect(table(page)).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages);
  });

  test("Navigating to deleted game shows error, not stale state", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await seedLocalStorage(page, {
      "toast-autoclose-enabled": false,
    });

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await exitGameViaMenu(page);

    await page.goto(`/${DEFAULT_RULES_ID}/FAKEGAME`);

    await expect(page.getByTestId("game-not-found")).toBeVisible({
      timeout: 15000,
    });

    // No table and no seats of a game that does not exist.
    await expect(table(page)).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages, [/Failed to fetch/]);
  });

  test("Can leave game and return to Home", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });

    await exitGameViaMenu(page);
    await expect(page.getByTestId("home")).toBeVisible();

    assertNoConsoleErrors(consoleMessages);
  });

  test("Seat cannot be stolen by different player", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

    // Someone else, in another browser, opens the same game.
    const newContext = await browser.newContext();
    const newPage = await newContext.newPage();
    await joinTable(newPage, gameId);

    // P1 is taken, so they sit in P2, the free seat.
    await expect(
      newPage.locator('[data-testid="seat-pod"].is-mine[data-seat-id="P2"]')
    ).not.toHaveCount(0, { timeout: 15000 });
    await expect(
      page.locator('[data-testid="seat-pod"].is-mine[data-seat-id="P1"]')
    ).not.toHaveCount(0);

    await newContext.close();
    assertNoConsoleErrors(consoleMessages);
  });

  test("The same player opening a new tab takes the seat over", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

    // Same browser, so the same player: the newer tab gets the seat.
    const newPage = await context.newPage();
    await newPage.goto(`/${DEFAULT_RULES_ID}/${gameId}`);

    await expect(newPage.getByTestId("game-table")).toBeVisible({
      timeout: 15000,
    });
    await expect(
      newPage.locator('[data-testid="seat-pod"].is-mine[data-seat-id="P1"]')
    ).not.toHaveCount(0);
    await expect(stillWaiting(newPage)).toBeVisible();

    await newPage.close();
    assertNoConsoleErrors(consoleMessages);
  });

  test("Losing the connection on Home shows Offline and leaves Home usable", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await goToLobby(page);

    await simulateOffline(page, context);
    await expect(serverStatus(page)).toHaveAttribute("data-state", "offline", {
      timeout: 10000,
    });
    await expect(page.getByTestId("family-offline")).toBeVisible();
    await expect(reconnecting(page)).toHaveCount(0);
    await expect(page.getByTestId("game-list")).toBeVisible();

    await simulateOnline(page, context);
    await expect(serverStatus(page)).toHaveCount(0, { timeout: 15000 });
    await expect(page.getByTestId("family-offline")).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages, [
      /ERR_INTERNET_DISCONNECTED/,
      /Failed to fetch/,
      /Failed to load/,
    ]);
  });

  test("Disconnection during game recovers gracefully on reconnect", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);
    await page.locator(".game-layout").first().waitFor();

    await simulateOffline(page, context);
    await expect(reconnecting(page)).toBeVisible({ timeout: 10000 });
    // The overlay stays while offline.
    await expect(reconnecting(page)).toBeVisible();

    await simulateOnline(page, context);
    await expect(reconnecting(page)).toHaveCount(0, { timeout: 15000 });

    const gameLayout = page.locator(".game-layout").first();
    const homeHeading = page.getByRole("heading", { name: /AnyCard/i });
    await expect(gameLayout.or(homeHeading)).toBeVisible();

    assertNoConsoleErrors(consoleMessages, [
      /ERR_INTERNET_DISCONNECTED/,
      /Failed to fetch/,
      /Failed to poll active games/,
      /Failed to load lobby data/,
    ]);
  });

  test("Rapid disconnect/reconnect cycles are handled gracefully", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });

    // Rapid disconnect/reconnect cycles (2 cycles to test stability).
    // Brief pauses between each toggle are needed to give the connection time to
    // detect the state change; these are inherently timing-dependent and cannot
    // be replaced with assertions.
    for (let i = 0; i < 2; i++) {
      await simulateOffline(page, context);
      await page.waitForTimeout(500);
      await simulateOnline(page, context);
      await page.waitForTimeout(500);
    }

    await expect(reconnecting(page)).toHaveCount(0, { timeout: 15000 });
    await expect(table(page)).toBeVisible();
    await expect(stillWaiting(page)).toBeVisible();

    assertNoConsoleErrors(consoleMessages, [/ERR_INTERNET_DISCONNECTED/]);
  });

  test("Seats given to bots cannot be taken by a person", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await seedLocalStorage(page, {
      "toast-autoclose-enabled": false,
    });

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await otherPage.goto("/");
    await joinFamily(otherPage);
    await otherPage.goto(`/${DEFAULT_RULES_ID}/${gameId}`);

    // Every seat is taken: they are told so and land on Home.
    await expect(
      otherPage.getByText("Every seat at that table is taken.")
    ).toBeVisible({
      timeout: 15000,
    });
    await expect(otherPage.getByTestId("home")).toBeVisible();
    await expect(table(otherPage)).toHaveCount(0);

    await other.close();
    assertNoConsoleErrors(consoleMessages);
  });

  test("Back to Home keeps the seat; Continue takes it again", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });
    await exitGameViaMenu(page);

    await page.getByTestId(`continue:${gameId}`).click();

    await expect(table(page)).toBeVisible({ timeout: 15000 });
    await expect(stillWaiting(page)).toBeVisible();
    expect(gameIdOf(page)).toBe(gameId);

    assertNoConsoleErrors(consoleMessages);
  });

  test("Page visibility wake-up maintains connection", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });

    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        value: true,
        writable: true,
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await expect(table(page)).toBeVisible();

    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        value: false,
        writable: true,
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await expect(table(page)).toBeVisible();
    await expect(stillWaiting(page)).toBeVisible();

    assertNoConsoleErrors(consoleMessages);
  });

  test("Starting new game during disconnection works after reconnection", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await goToLobby(page);

    await simulateOffline(page, context);
    await expect(serverStatus(page)).toHaveAttribute("data-state", "offline", {
      timeout: 10000,
    });

    await simulateOnline(page, context);
    await expect(serverStatus(page)).toHaveCount(0, { timeout: 15000 });

    // Without reloading: open a table for the family from the same page.
    await openGame(page, DEFAULT_RULES_ID);
    await page.getByTestId("play").click();

    await expect(table(page)).toBeVisible({ timeout: 15000 });
    await expect(stillWaiting(page)).toBeVisible();

    assertNoConsoleErrors(consoleMessages, [
      /ERR_INTERNET_DISCONNECTED/,
      /Failed to fetch/,
      /Failed to load server config/,
    ]);
  });

  test("Joining existing game during disconnection queues until reconnection", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();

    await goToLobby(otherPage);

    await otherContext.setOffline(true);
    await otherPage.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
    });

    await expect(serverStatus(otherPage)).toHaveAttribute(
      "data-state",
      "offline",
      { timeout: 10000 }
    );

    // Navigation fails because the browser is offline; the error is expected.
    const navigationPromise = otherPage
      .goto(`/${DEFAULT_RULES_ID}/${gameId}`)
      .catch(() => {});

    await otherContext.setOffline(false);
    // No "online" event here: the pending navigation reloads the page, which
    // would destroy the execution context before evaluate() can run.

    await expect(serverStatus(otherPage)).toHaveCount(0, { timeout: 15000 });

    await navigationPromise;

    // Chrome's offline error page does not reload by itself.
    const seated = table(otherPage);
    try {
      await expect(seated).toBeVisible({ timeout: 5000 });
    } catch {
      await otherPage.reload();
      await expect(seated).toBeVisible({ timeout: 20000 });
    }

    await otherContext.close();
    assertNoConsoleErrors(consoleMessages);
  });

  test("Can disconnect and reconnect while in a game's sheet", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await goToLobby(page);
    await openGame(page, DEFAULT_RULES_ID);
    await page.getByText("Play a particular deal").click();
    await page.locator("#game-seed").fill(DEFAULT_SEED);

    await simulateOffline(page, context);
    await expect(serverStatus(page)).toHaveAttribute("data-state", "offline", {
      timeout: 10000,
    });

    await simulateOnline(page, context);
    await expect(serverStatus(page)).toHaveCount(0, { timeout: 15000 });

    // The sheet is still there with the seed filled in.
    await expect(page.locator("#game-seed")).toHaveValue(DEFAULT_SEED);
    await page.getByTestId("play").click();
    await expect(table(page)).toBeVisible({ timeout: 15000 });

    assertNoConsoleErrors(consoleMessages, [/ERR_INTERNET_DISCONNECTED/]);
  });

  test("Can go back Home after disconnection and reconnection", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });

    await simulateOffline(page, context);
    await expect(reconnecting(page)).toBeVisible({ timeout: 10000 });

    await simulateOnline(page, context);
    await expect(reconnecting(page)).toHaveCount(0, { timeout: 15000 });

    await exitGameViaMenu(page);
    await expect(page.getByTestId("home")).toBeVisible();

    assertNoConsoleErrors(consoleMessages, [/ERR_INTERNET_DISCONNECTED/]);
  });

  test("A game the server no longer has returns the user to Home", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);
    await expect(page.locator(".game-layout").first()).toBeVisible({
      timeout: 15000,
    });

    // A game the server does not have, as after a restart without saves: the
    // table's address with its id altered (the server offers no way to delete
    // a game).
    const missingUrl = page
      .url()
      .replace(
        gameId,
        gameId.slice(0, -1) + (gameId.endsWith("a") ? "b" : "a")
      );

    const newPage = await context.newPage();
    await newPage.goto(missingUrl);

    const errorMessage = newPage.getByText(
      /Game Not Found|not available|not found/i
    );
    const homeHeading = newPage.getByRole("heading", { name: /AnyCard/i });
    // The message shows over Home, so both may be visible at once.
    await expect(errorMessage.or(homeHeading).first()).toBeVisible({
      timeout: 15000,
    });

    await expect(newPage.locator(".game-layout").first()).not.toBeVisible();

    await page.close();

    assertNoConsoleErrors(consoleMessages, [
      /Failed to fetch/,
      /Game not found/,
      /Failed to verify game existence/,
    ]);
  });
});
