import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

const startSet = (state: GameState): ClientIntent => ({
  type: "action",
  gameId: state.gameId,
  playerId: state.currentPlayer ?? state.players[0].id,
  action: "start-bolshevik-set",
});

/** A seeded table between deals, with `rulesState` fields overridden. */
function between(rulesState: Record<string, unknown>): GameState {
  const state: GameState = {
    ...loadAndValidateGameConfig("skruuvi", "BOLSHEVIK-SET-1"),
    gameId: "bolshevik-set",
  };
  return {
    ...state,
    rulesState: { ...(state.rulesState as object), ...rulesState },
  };
}

const offered = (state: GameState) =>
  legalIntentsForPlayer(state, [], state.currentPlayer ?? "N").some(
    (intent) =>
      intent.type === "action" && intent.action === "start-bolshevik-set"
  );

test("a Skruuvi match may start one Bolshevik set", async () => {
  const fresh = between({});
  assert.ok(offered(fresh));
  assert.ok((await stepIntent(fresh, [], startSet(fresh))).valid);

  const played = between({ bolshevikSetPlayed: true });
  assert.equal(offered(played), false);
  assert.equal((await stepIntent(played, [], startSet(played))).valid, false);
});

test("a Bolshevik set cannot be restarted while it runs", async () => {
  const running = between({
    bolshevik: {
      active: true,
      dealsPlayed: 2,
      declarersPlayed: ["N", "E"],
      rawScores: { N: 0, E: 0, S: 0, W: 0 },
    },
  });
  assert.equal(offered(running), false);
  assert.equal((await stepIntent(running, [], startSet(running))).valid, false);
});
