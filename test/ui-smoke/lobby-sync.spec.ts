import { test, expect, type Page } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  exitGameViaMenu,
  fillWithBots,
  goToLobby,
  joinTable,
  openFamilyTable,
  trackConsoleMessages,
} from "./helpers";

/** What a table with people shows everyone at it, and on Home. */

const podOf = (page: Page, seatId: string) =>
  page.locator(`[data-testid="seat-pod"][data-seat-id="${seatId}"]`).first();

test.describe("UI Smoke Tests - Table State Synchronization", () => {
  test("Home loads available games list", async ({ page }) => {
    const consoleMessages = trackConsoleMessages(page);

    await goToLobby(page);

    await expect(page.getByTestId("home")).toBeVisible({ timeout: 30000 });
    await expect(
      page.getByRole("heading", { name: /Loading games/i })
    ).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages);
  });

  test("Open tables on Home update when someone opens a table", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);
    await goToLobby(page);

    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    const gameId = await openFamilyTable(otherPage, {
      seed: `test-${Date.now()}`,
    });

    await expect(page.getByTestId(`join-table:${gameId}`)).toBeVisible();

    await otherContext.close();
    assertNoConsoleErrors(consoleMessages);
  });

  test("A seat shows who sat down there, for everyone at the table", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);
    const gameId = await openFamilyTable(page, {
      rulesId: "bridge",
      seed: DEFAULT_SEED,
    });
    await expect(podOf(page, "E")).toHaveClass(/is-open/);

    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await joinTable(otherPage, gameId, { rulesId: "bridge", seatId: "E" });

    await expect(podOf(page, "E")).not.toHaveClass(/is-open/);
    await expect(podOf(page, "E")).toContainText(/Tester/);
    await expect(page.getByTestId("turn-bar")).toContainText(
      "Waiting for 2 players"
    );

    await otherContext.close();
    assertNoConsoleErrors(consoleMessages);
  });

  test("Filling the empty seats with bots starts the table for everyone at it", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);
    const gameId = await openFamilyTable(page, {
      rulesId: "bridge",
      seed: DEFAULT_SEED,
    });
    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await joinTable(otherPage, gameId, { rulesId: "bridge", seatId: "S" });

    await fillWithBots(page);
    await expect(otherPage.getByTestId("fill-with-bots")).toHaveCount(0);
    await otherPage.getByRole("button", { name: "Skip dealing" }).click();
    await expect(podOf(otherPage, "W")).not.toHaveClass(/is-open/);

    await otherContext.close();
    assertNoConsoleErrors(consoleMessages);
  });

  test("The table deals for everyone once the last seat is taken", async ({
    page,
    browser,
  }) => {
    const consoleMessages = trackConsoleMessages(page);
    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await joinTable(otherPage, gameId, { seatId: "P2" });

    await expect(page.getByTestId("fill-with-bots")).toHaveCount(0);
    await expect(podOf(page, "P2")).toContainText("cards");
    await expect(podOf(otherPage, "P1")).toContainText("cards");

    await otherContext.close();
    assertNoConsoleErrors(consoleMessages, [
      /Failed to fetch/i, // fetchWithTimeout may log network errors during context teardown
    ]);
  });

  test("Back to Home keeps the table, and Continue returns to it", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);
    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

    await exitGameViaMenu(page);
    await page.getByTestId(`continue:${gameId}`).click();

    await expect(page.getByTestId("game-table")).toBeVisible();
    await expect(page.getByTestId("fill-with-bots")).toBeVisible();

    assertNoConsoleErrors(consoleMessages);
  });

  test("A player who leaves keeps their seat", async ({ page, browser }) => {
    const consoleMessages = trackConsoleMessages(page);
    const gameId = await openFamilyTable(page, {
      rulesId: "bridge",
      seed: DEFAULT_SEED,
    });

    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await joinTable(otherPage, gameId, { rulesId: "bridge", seatId: "E" });
    await expect(podOf(page, "E")).not.toHaveClass(/is-open/);

    await exitGameViaMenu(otherPage);
    await expect(podOf(page, "E")).toHaveClass(/is-away/);
    await otherContext.close();

    // Someone else coming by the table's address sits in a free seat, not
    // in the seat of the one who is away.
    const thirdContext = await browser.newContext();
    const thirdPage = await thirdContext.newPage();
    await joinTable(thirdPage, gameId, { rulesId: "bridge" });
    await expect(
      thirdPage.locator('[data-testid="seat-pod"].is-mine[data-seat-id="S"]')
    ).not.toHaveCount(0);
    await expect(podOf(page, "E")).toHaveClass(/is-away/);

    await thirdContext.close();
    assertNoConsoleErrors(consoleMessages);
  });
});
