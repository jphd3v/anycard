import { test, expect } from "@playwright/test";
import { openSavedGame, playedGame } from "./savedTable";
import { waitForSettledTable } from "./helpers";

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`visible table cards do not need a persistent count at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openSavedGame(
      page,
      await playedGame("shithead", 20),
      viewport.width > 700 ? "game-table" : "role-table"
    );
    await waitForSettledTable(page);
    for (const seat of ["P1", "P2", "P3"]) {
      await expect(page.getByTestId(`pile-count:${seat}-down`)).not.toHaveClass(
        /is-shown/
      );
    }
    await expect(page.getByTestId("pile-count:deck")).toHaveClass(/is-shown/);
    await expect(page.getByTestId("pile-count:discard")).toHaveClass(
      /is-shown/
    );
  });
}
