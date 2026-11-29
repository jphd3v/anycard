import { test, expect } from "@playwright/test";
import { chooseCard, waitForSettledTable } from "./helpers";
import { openSavedGame } from "./savedTable";
import { loadAndValidateGameConfig } from "../../backend/src/game-config.js";
import * as state from "../../backend/src/state.js";
import { legalIntentsForPlayer } from "../../backend/src/rule-engine.js";
import { replayMoves } from "../../backend/src/session/intent-pipeline.js";
import { savedGameOf } from "../../backend/src/session/saved-games.js";

for (const [size, mode] of [
  ["phone", "click"],
  ["phone", "drag"],
  ["desktop", "click"],
] as const) {
  test(`${size}: give a card to a partner by ${mode}`, async ({ page }) => {
    const gameId = "exchange-repro";
    const initial = loadAndValidateGameConfig("skruuvi", "EXCHANGE-REPRO");
    state.initGame({ ...initial, gameId });
    for (const seat of ["E", "S", "W"]) state.setSeatBot(gameId, seat, true);
    for (const playerId of ["N", "N", "E", "S", "W"]) {
      const action =
        playerId === "N" && !state.getEvents(gameId).length
          ? "start-game"
          : "pass";
      const result = await replayMoves(gameId, [
        { type: "action", gameId, playerId, action },
      ]);
      expect(result.refused).toBeUndefined();
    }
    for (const playerId of ["E", "S"]) {
      const game = state.projectState(gameId)!;
      const move = legalIntentsForPlayer(
        game,
        state.getEvents(gameId),
        playerId
      ).find((i) => i.type === "move")!;
      const result = await replayMoves(gameId, [{ ...move, gameId }]);
      expect(result.refused).toBeUndefined();
    }
    const save = savedGameOf(gameId)!;
    state.closeGame(gameId);
    await page.setViewportSize(
      size === "phone"
        ? { width: 390, height: 844 }
        : { width: 1280, height: 800 }
    );
    await page.addInitScript(
      (moveMode) => localStorage.setItem("move-type", JSON.stringify(moveMode)),
      mode
    );
    await openSavedGame(
      page,
      save,
      size === "phone" ? "role-table" : "game-table"
    );
    await waitForSettledTable(page);
    const card = page
      .getByTestId("pile:N-hand")
      .locator('[data-testid^="card:"]')
      .first();
    const count = await page
      .getByTestId("pile:N-hand")
      .locator('[data-testid^="card:"]')
      .count();
    const recipient = page.locator(
      '[data-testid="seat-pod"][data-seat-id="S"]'
    );
    if (mode === "click") {
      await chooseCard(card);
      await recipient.click({ timeout: 5000 });
    } else {
      const from = await card.boundingBox();
      const to = await recipient.boundingBox();
      await page.mouse.move(from!.x + 8, from!.y + 8);
      await page.mouse.down();
      await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, {
        steps: 15,
      });
      await page.mouse.up();
    }
    await expect(
      page.getByTestId("pile:N-hand").locator('[data-testid^="card:"]')
    ).toHaveCount(count - 1);
  });
}
