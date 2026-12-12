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

const dealNumber = (state: GameState) =>
  (state.rulesState as { dealNumber?: number }).dealNumber ?? 0;

test("every Katko hand is dealt from the whole pack, shuffled afresh", async () => {
  let state: GameState = {
    ...loadAndValidateGameConfig("katko", "KATKO-DEAL-1"),
    gameId: "katko-deal",
  };
  const events: GameEvent[] = [];
  const hands: string[] = [];
  for (let moves = 0; moves < 400 && dealNumber(state) < 4; moves += 1) {
    const seat = state.currentPlayer ?? state.players[0].id;
    const intent = legalIntentsForPlayer(state, events, seat)[0];
    assert.ok(intent, `${seat} has a move`);
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid, JSON.stringify(intent));
    events.push(...result.engineEvents);
    const dealt = dealNumber(result.state) !== dealNumber(state);
    state = result.state;
    if (!dealt || state.winner) continue;
    assert.equal(
      state.piles["deck"].cardIds?.length,
      42,
      "the rest of the pack"
    );
    assert.equal(
      state.piles["discard"].cardIds?.length ?? 0,
      0,
      "no cards set aside"
    );
    hands.push(
      JSON.stringify([
        state.piles["P1-hand"].cardIds,
        state.piles["P2-hand"].cardIds,
      ])
    );
  }
  assert.equal(hands.length, 4, "four hands dealt");
  assert.equal(new Set(hands).size, 4, "each hand is a new deal");
});
