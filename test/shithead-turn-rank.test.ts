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

/** The first play-phase position of a seeded game, reached by legal moves. */
async function playPhase(): Promise<GameState> {
  let state: GameState = {
    ...loadAndValidateGameConfig("shithead", "TURN-RANK-1"),
    gameId: "turn-rank",
  };
  const events: GameEvent[] = [];
  for (let moves = 0; moves < 50; moves += 1) {
    const rulesState = state.rulesState as { phase?: string };
    if (rulesState.phase === "play") return structuredClone(state);
    const seat = state.currentPlayer ?? state.players[0].id;
    const [intent] = legalIntentsForPlayer(state, events, seat);
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid);
    events.push(...result.engineEvents);
    state = result.state;
  }
  throw new Error("no play phase reached");
}

test("a Shithead player who played a rank this turn may play only more of that rank", async () => {
  const state = await playPhase();
  const seat = state.currentPlayer!;
  const ofRank = (rank: string) =>
    Object.values(state.cards).find(
      (card) =>
        card.rank === rank &&
        !state.piles[`${seat}-hand`].cardIds.includes(card.id)
    )!.id;
  const five = ofRank("5");
  const nine = ofRank("9");
  for (const pile of Object.values(state.piles)) {
    pile.cardIds = pile.cardIds.filter((id) => id !== five && id !== nine);
  }
  state.piles[`${seat}-hand`].cardIds.push(five, nine);
  (state.rulesState as { turnRankPlayed: string }).turnRankPlayed = "5";

  const result = await stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: seat,
    fromPileId: `${seat}-hand`,
    toPileId: "discard",
    cardId: nine,
  });
  assert.equal(result.valid, false);
});
