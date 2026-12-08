import { test, expect } from "@playwright/test";
import { waitForSettledTable } from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/presenter/viewPresenter.ts (the count),
// frontend/src/components/TurnBar.tsx

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  reducedMotion: "reduce",
});

test("Cribbage's show is counted part by part, and the board opens when asked", async ({
  page,
}) => {
  // Thirty-one moves in, the hands are ready to show.
  await openSavedGame(page, await playedGame("cribbage", 31));
  await waitForSettledTable(page);
  // Each seat presses Ready before the count; a bot seat does it by itself.
  await page.getByTestId("bar-action:ready").click();

  const bar = page.getByTestId("turn-bar");
  const step = page.getByTestId("count-step");
  await expect(bar).toContainText("The count · 1 of 3");
  await expect(step).toHaveCount(1);
  await expect(step).toContainText("hand");
  // The board waits for the count.
  await expect(page.getByText("Cribbage Board")).toHaveCount(0);

  const play = page.getByTestId("count-play");
  await expect(play).toHaveText("Watch"); // it waits to be played
  await play.click();
  await expect(play).toHaveText("Pause");
  await play.click();
  await expect(play).toHaveText("Watch");
  await expect(bar).toContainText("1 of 3");
  await page.getByTestId("count-next").click();
  await expect(bar).toContainText("2 of 3");
  await page.getByTestId("count-back").click();
  await expect(bar).toContainText("1 of 3");
  await page.getByTestId("count-next").click();
  await page.getByTestId("count-next").click();
  await expect(bar).toContainText("3 of 3");
  await expect(step).toContainText("crib");
  await expect(page.getByTestId("count-next")).toBeDisabled();
  await expect(play).toHaveText("Rewatch");

  // Done ends the count; the scores wait for the player to ask.
  await page.getByTestId("count-skip").click();
  await expect(step).toHaveCount(0);
  await expect(bar).toContainText("The round is over");
  await expect(page.getByText("Cribbage Board")).toHaveCount(0);
  await page.getByTestId("round-scores").click();
  await expect(page.getByText("Cribbage Board").first()).toBeVisible();
});
