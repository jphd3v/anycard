import { isOver } from "../shared/outcome.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

/**
 * A pass takes a card from the next hand. When nobody can play, a pick that
 * came out the same on every pass sent the same cards round the table for
 * ever; every game must still end.
 */
test("Ristiseiska ends even when nobody can play for a while", async () => {
  for (let seedIndex = 0; seedIndex < 40; seedIndex += 1) {
    let state: GameState = {
      ...loadAndValidateGameConfig("ristiseiska", `PASSING-${seedIndex}`),
      gameId: `passing-${seedIndex}`,
    };
    const events: GameEvent[] = [];
    let moves = 0;
    for (; moves < 600 && !isOver(state); moves += 1) {
      const seat = state.currentPlayer ?? state.players[0].id;
      const legal = legalIntentsForPlayer(state, events, seat);
      const intent =
        legal.find((candidate) => candidate.type === "move") ?? legal[0];
      assert.ok(intent, `seed ${seedIndex}: ${seat} has a move`);
      const result = await stepIntent(state, events, intent);
      assert.ok(result.valid, JSON.stringify(intent));
      events.push(...result.engineEvents);
      state = result.state;
    }
    assert.ok(
      state.winner,
      `seed ${seedIndex}: no winner after ${moves} moves`
    );
  }
});
