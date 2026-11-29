import { test, expect } from "@playwright/test";
import { openSavedGame, playedGame } from "./savedTable";
import { waitForSettledTable } from "./helpers";

test("single Golf card places keep their tooltip without a count badge", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSavedGame(page, await playedGame("golf", 3), "game-table");
  await waitForSettledTable(page);
  for (const seat of ["P1", "P2"]) {
    for (const place of ["far-left", "far-right", "near-left", "near-right"]) {
      const id = `${seat}-${place}`;
      const pile = page.getByTestId(`pile:${id}`);
      await expect(pile).toHaveAttribute("title", /1 card/);
      await pile.hover();
      await expect(page.getByTestId(`pile-count:${id}`)).toHaveCount(0);
    }
  }
  await expect(page.getByTestId("pile-count:deck")).toHaveClass(/is-shown/);
  await expect(page.getByTestId("pile-count:discard")).toHaveClass(/is-shown/);
});
