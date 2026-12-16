import { test, expect } from "@playwright/test";
import { openSavedGame, playedGame } from "./savedTable";
import { waitForSettledTable, chooseCard } from "./helpers";
import { loadAndValidateGameConfig } from "../../backend/src/game-config.js";
import * as state from "../../backend/src/state.js";
import { replayMoves } from "../../backend/src/session/intent-pipeline.js";
import { savedGameOf } from "../../backend/src/session/saved-games.js";

async function deals() {
  const gameId = "bidding-width";
  state.initGame({
    ...loadAndValidateGameConfig("bridge", "BIDDING-WIDTH"),
    gameId,
  });
  for (const seat of ["E", "S", "W"]) state.setSeatBot(gameId, seat, true);
  const action = async (playerId: string, name: string) => {
    const result = await replayMoves(gameId, [
      { type: "action", gameId, playerId, action: name },
    ]);
    expect(result.refused).toBeUndefined();
  };
  await action("N", "start-game");
  const first = savedGameOf(gameId)!;
  for (const seat of ["N", "E", "S", "W"]) await action(seat, "pass");
  await action("E", "start-game");
  for (const seat of ["E", "S", "W"]) await action(seat, "pass");
  const second = savedGameOf(gameId)!;
  state.closeGame(gameId);
  return { first, second };
}

test("Bridge bidding width stays stable between deals", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { first, second } = await deals();
  await openSavedGame(page, first);
  await waitForSettledTable(page);
  const box = page.locator(
    ".action-panel-slot[data-open='true'] .header-protrude"
  );
  await expect(box).toBeVisible();
  const before = await box.boundingBox();
  await openSavedGame(page, second);
  await waitForSettledTable(page);
  await expect(box).toBeVisible();
  const after = await box.boundingBox();
  expect(after!.width).toBeCloseTo(before!.width, 0);
});

for (const size of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`Bridge bidding width after playing a complete deal at ${size.width}x${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.addInitScript(() => {
      localStorage.setItem("move-type", JSON.stringify("click"));
      localStorage.setItem("language", JSON.stringify("fi"));
    });
    await openSavedGame(page, await playedGame("bridge", 1));
    await waitForSettledTable(page);
    const box = page.locator(
      ".action-panel-slot[data-open='true'] .header-protrude"
    );
    const before = await box.boundingBox();
    await openSavedGame(page, await playedGame("bridge", 90));
    for (
      let i = 0;
      i < 12 && !(await page.getByTestId("next-round").isVisible());
      i++
    ) {
      await waitForSettledTable(page);
      if (await page.getByTestId("next-round").isVisible()) break;
      const card = page
        .locator('[data-testid^="card:"].cursor-pointer')
        .first();
      await chooseCard(card);
      await page.getByTestId("pile:trick").click();
    }
    await expect(page.getByTestId("next-round")).toBeVisible({
      timeout: 30000,
    });
    await page.getByTestId("next-round").click();
    const skip = page.getByRole("button", { name: "Ohita jakaminen" });
    if (await skip.isVisible()) await skip.click();
    await expect(box).toBeVisible({ timeout: 30000 });
    await waitForSettledTable(page);
    const after = await box.boundingBox();
    expect(after!.width).toBeCloseTo(before!.width, 0);
  });
}

test("the contract in the turn prompt reads as one line of text", async ({
  page,
}) => {
  const gameId = "contract-prompt";
  state.initGame({
    ...loadAndValidateGameConfig("bridge", "BIDDING-WIDTH"),
    gameId,
  });
  for (const seat of ["E", "S", "W"]) state.setSeatBot(gameId, seat, true);
  for (const [playerId, action] of [
    ["N", "start-game"],
    ["N", "1D"],
    ["E", "pass"],
    ["S", "pass"],
    ["W", "pass"],
  ]) {
    const result = await replayMoves(gameId, [
      { type: "action", gameId, playerId, action },
    ]);
    expect(result.refused).toBeUndefined();
  }
  const save = savedGameOf(gameId)!;
  state.closeGame(gameId);

  await page.setViewportSize({ width: 412, height: 915 });
  await openSavedGame(page, save);
  await waitForSettledTable(page);
  const glyph = page.locator(".turn-prompt .suit-glyph");
  await expect(glyph).toHaveCount(1);
  // The level right before the suit sign sits beside it on the same line.
  const gap = await glyph.evaluate((el) => {
    const level = el.previousSibling ?? el.parentElement!.previousSibling;
    const range = document.createRange();
    const text = level!.textContent!;
    range.setStart(level!, text.length - 1);
    range.setEnd(level!, text.length);
    const before = range.getBoundingClientRect();
    const sign = el.getBoundingClientRect();
    return {
      dx: sign.left - before.right,
      dy: Math.abs(
        sign.top + sign.height / 2 - (before.top + before.height / 2)
      ),
    };
  });
  expect(gap.dx).toBeLessThan(4);
  expect(gap.dy).toBeLessThan(4);
});
