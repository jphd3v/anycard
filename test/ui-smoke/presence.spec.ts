import { test, expect, type Page } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  exitGameViaMenu,
  joinTable,
  openFamilyTable,
  trackConsoleMessages,
  waitForSettledTable,
} from "./helpers";

const podOf = (page: Page, seatId: string) =>
  page.locator(`[data-testid="seat-pod"][data-seat-id="${seatId}"]`).first();

test("a table with people waits for its open seats, then deals when the last one sits down", async ({
  page,
  browser,
}) => {
  const errors = trackConsoleMessages(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });
  await expect(page.getByTestId("turn-bar")).toContainText(
    "Waiting for 1 player"
  );
  await expect(podOf(page, "P2")).toHaveClass(/is-open/);

  const other = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const otherPage = await other.newPage();
  await joinTable(otherPage, gameId);

  await expect(page.getByTestId("fill-with-bots")).toHaveCount(0);
  await waitForSettledTable(page);
  await expect(podOf(page, "P2")).not.toHaveClass(/is-open/);
  await expect(podOf(page, "P2")).toContainText("cards");
  await other.close();
  assertNoConsoleErrors(errors);
});

test("a player who leaves the table shows as away, and their hand fades, until they are back", async ({
  page,
  browser,
}) => {
  const errors = trackConsoleMessages(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const gameId = await openFamilyTable(page, { seed: DEFAULT_SEED });

  const other = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const otherPage = await other.newPage();
  await joinTable(otherPage, gameId);
  await waitForSettledTable(page);

  const pod = podOf(page, "P2");
  await expect(pod).not.toHaveClass(/is-away/);

  await exitGameViaMenu(otherPage);
  await expect(pod).toHaveClass(/is-away/);
  await expect(pod).toContainText("Away");
  await expect(page.locator("[data-owner-away]")).toHaveCount(1);

  // Back at the table, in the seat they hold.
  await otherPage.getByTestId(`continue:${gameId}`).click();
  await expect(otherPage.getByTestId("game-table")).toBeVisible();
  await expect(pod).not.toHaveClass(/is-away/);
  await expect(page.locator("[data-owner-away]")).toHaveCount(0);

  await other.close();
  assertNoConsoleErrors(errors);
});

test("the one at the table fills the open seats with bots and the game deals", async ({
  page,
}) => {
  const errors = trackConsoleMessages(page);
  await openFamilyTable(page, { rulesId: "bridge", seatId: "E" });
  await expect(page.getByTestId("turn-bar")).toContainText(
    "Waiting for 3 players"
  );
  await page.getByTestId("fill-with-bots").click();
  await expect(page.getByTestId("fill-with-bots")).toHaveCount(0);
  await page.getByRole("button", { name: "Skip dealing" }).click();
  await waitForSettledTable(page);
  await expect(podOf(page, "N")).toContainText("13 cards");
  assertNoConsoleErrors(errors);
});
