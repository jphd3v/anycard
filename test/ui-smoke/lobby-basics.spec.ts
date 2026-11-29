import { test, expect } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  fillWithBots,
  joinTable,
  openFamilyTable,
  seedLocalStorage,
  sitAt,
  trackConsoleMessages,
} from "./helpers";

/** The way into a table with people: the game's sheet, its address, bots. */
test.describe("UI Smoke Tests - Family Table Basics", () => {
  test("Play opens the table in the first seat; before the deal you move by tapping an open seat", async ({
    page,
  }) => {
    const consoleMessages = trackConsoleMessages(page);

    await openFamilyTable(page, { rulesId: "bridge" });
    const mine = (seatId: string) =>
      page.locator(
        `[data-testid="seat-pod"].is-mine[data-seat-id="${seatId}"]`
      );
    await expect(mine("N")).not.toHaveCount(0);

    await sitAt(page, "E");
    await expect(mine("N")).toHaveCount(0);
    await expect(
      page.locator('[data-testid="seat-pod"].is-open[data-seat-id="N"]')
    ).not.toHaveCount(0);
    await expect(page.getByTestId("turn-bar")).toContainText(
      "Waiting for 3 players"
    );

    assertNoConsoleErrors(consoleMessages);
  });

  test("Join a table by its address", async ({ page, browser }) => {
    const consoleMessages = trackConsoleMessages(page);

    const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();
    await joinTable(otherPage, gameId);

    await expect(otherPage.getByTestId("game-table")).toBeVisible();

    await otherContext.close();
    assertNoConsoleErrors(consoleMessages);
  });

  test("Filling the empty seats with bots deals the table", async ({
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

    await fillWithBots(page);
    await expect(
      page.locator('[data-testid="seat-pod"][data-seat-id="P2"]').first()
    ).toContainText("cards");
    await expect(
      page.getByText(/You are not joined to this game/i)
    ).toHaveCount(0);

    assertNoConsoleErrors(consoleMessages);
  });
});
