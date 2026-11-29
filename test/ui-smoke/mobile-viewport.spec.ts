import { test, expect, devices } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_RULES_ID,
  DEFAULT_SEED,
  fillWithBots,
  goToLobby,
  openFamilyTable,
  openGame,
  simulateOffline,
  simulateOnline,
  trackConsoleMessages,
} from "./helpers";

// Use iPhone viewport
test.use(devices["iPhone 13"]);

// Mobile device emulation only works reliably in Chromium
test.describe("UI Smoke Tests - Mobile Viewport", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "Mobile viewport tests only run on Chromium"
  );
  test("Mobile - Home → a game's sheet with one Play", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await goToLobby(page);
    await openGame(page, DEFAULT_RULES_ID);

    await expect(page.getByTestId("play")).toBeInViewport();
    await expect(page.getByRole("radiogroup")).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages);
  });

  test("Mobile - Open a table and wait at it", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });

    await expect(
      page.locator('[data-testid="seat-pod"][data-seat-id="P2"]').first()
    ).toHaveClass(/is-open/);
    await expect(page.getByTestId("fill-with-bots")).toBeVisible();

    assertNoConsoleErrors(consoleMessages, [/404/]);
  });

  test("Mobile - Fill the table with bots and start the game", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });
    await fillWithBots(page);

    await expect(page.locator(".game-layout").first()).toBeVisible({
      timeout: 15000,
    });

    assertNoConsoleErrors(consoleMessages, [/404/]);
  });

  test("Mobile - Network disconnect shows reconnecting overlay", async ({
    page,
    context,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { seed: DEFAULT_SEED });

    // Simulate network disconnect
    await simulateOffline(page, context);

    // Should show reconnecting overlay
    await expect(page.getByText(/Reconnecting/i).first()).toBeVisible({
      timeout: 10000,
    });

    // Reconnect
    await simulateOnline(page, context);

    // Back at the waiting table, still in the seat
    await expect(page.getByTestId("fill-with-bots")).toBeVisible({
      timeout: 15000,
    });

    assertNoConsoleErrors(consoleMessages, [
      /ERR_INTERNET_DISCONNECTED/,
      /Failed to load resource/,
      /Failed to fetch/,
    ]);
  });
});
