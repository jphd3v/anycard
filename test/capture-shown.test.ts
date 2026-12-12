import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

/**
 * In a fishing game the capturing card comes from a hidden hand into a won
 * pile that a phone keeps at the seat, so a card moved straight there is
 * never seen face up. It is laid face up on the capture place first.
 */
for (const rulesId of ["kasino", "scopa"]) {
  test(`${rulesId}: a capturing card is laid face up on the capture place before it is taken`, async () => {
    let state: GameState = {
      ...loadAndValidateGameConfig(rulesId, `${rulesId}-capture-shown`),
      gameId: "capture",
    };
    const events: GameEvent[] = [];
    const play = async (intent: ClientIntent) => {
      const result = await stepIntent(state, events, intent);
      assert.ok(result.valid, JSON.stringify(intent));
      events.push(...result.engineEvents);
      state = result.state;
      return result.engineEvents;
    };

    for (let moves = 0; moves < 200; moves += 1) {
      const player = state.currentPlayer ?? state.players[0].id;
      const legal = legalIntentsForPlayer(state, events, player);
      const capture = legal.find(
        (intent) =>
          intent.type === "move" &&
          // Played to the shared capture place; saved games named the won pile.
          (intent.toPileId === "capture" || intent.toPileId === `${player}-won`)
      );
      if (capture?.type === "move") {
        const moved = (await play(capture)).filter(
          (event) => event.type === "move-cards"
        );
        const played = moved.find((event) =>
          event.cardIds.includes(capture.cardId!)
        );
        assert.equal(played?.fromPileId, capture.fromPileId);
        assert.equal(played?.toPileId, "capture");
        // A card with several possible captures waits there for the choice.
        const choice = legalIntentsForPlayer(state, events, player)[0];
        if (choice?.type === "action") await play(choice);
        assert.ok(
          state.piles[`${player}-won`].cardIds.includes(capture.cardId!),
          "the card ends in the won pile"
        );
        return;
      }
      const next = legal.find((intent) => intent.type === "action") ?? legal[0];
      assert.ok(next, "a move is legal");
      await play(next);
    }
    assert.fail("no capture came up");
  });
}
