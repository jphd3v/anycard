import { test, expect } from "@playwright/test";
import { finishedGame, openSavedGame } from "./savedTable";

test("Statistics starts empty and counts a game the player saw end", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  await page.getByTestId("home-stats").click();
  await expect(page.getByTestId("stats-empty")).toBeVisible();

  const save = await finishedGame("katko", "STATS-KATKO");
  await openSavedGame(page, save, "game-table");
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("game-results") ?? "[]")
    )
    .toContain(save.gameId);

  await page.goto("/?offline=1");
  await page.getByTestId("home-stats").click();
  const sheet = page.getByTestId("stats-sheet");
  await expect(sheet.getByTestId("stats-place:device")).toBeVisible();
  await expect(sheet.getByTestId("stats-place:online")).toHaveCount(0);
  await expect(sheet.getByTestId("stats-game:katko")).toBeVisible();
  const counted = await Promise.all(
    ["win", "loss", "tie"].map(async (result) =>
      Number(await sheet.getByTestId(`stats-count:${result}`).textContent())
    )
  );
  expect(counted.reduce((sum, n) => sum + n, 0)).toBe(1);
});
