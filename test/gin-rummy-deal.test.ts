import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

async function firstDeal(seed: string): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("gin-rummy", seed),
    gameId: `gin-deal-${seed}`,
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  return started.state;
}

test("gin-rummy: the first dealer is drawn at random from the game seed", async () => {
  const dealers = new Set<string>();
  for (let i = 0; i < 8; i++) {
    const seed = `GIN-FIRST-DEALER-${i}`;
    const state = await firstDeal(seed);
    const { dealer } = state.rulesState as { dealer: string };
    dealers.add(dealer);
    assert.notEqual(state.currentPlayer, dealer, "the non-dealer acts first");
    const again = await firstDeal(seed);
    assert.equal(
      (again.rulesState as { dealer: string }).dealer,
      dealer,
      "the same seed picks the same dealer"
    );
  }
  assert.deepEqual([...dealers].sort(), ["P1", "P2"]);
});
