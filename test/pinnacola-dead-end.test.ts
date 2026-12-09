import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

/**
 * North, past the draw, with two sevens already melded for team A and
 * `handSize` cards in hand: a seven to meld and others that fit no meld.
 */
async function northToMeld(handSize: number): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("pinnacola", "DEAD-END-1"),
    gameId: "pinnacola-dead-end",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "S",
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);
  state.currentPlayer = "N";

  const sevens = Object.values(state.cards)
    .filter((card) => card.rank === "7" && card.suit !== "red")
    .map((card) => card.id);
  const bySuit = new Map<string, number>();
  for (const id of sevens) bySuit.set(state.cards[id].suit, id);
  const [a, b, c] = [...bySuit.values()];
  const others = Object.values(state.cards)
    .filter((card) => !["7", "2", "JOKER"].includes(card.rank))
    .map((card) => card.id)
    .slice(0, handSize - 1);
  const keep = [c, ...others];

  const placed = new Set([a, b, ...keep]);
  const returned: number[] = [];
  for (const pile of Object.values(state.piles)) {
    returned.push(...pile.cardIds.filter((id) => !placed.has(id)));
    pile.cardIds = [];
  }
  state.piles["A-meld-0"].cardIds = [a, b];
  state.piles["N-hand"].cardIds = keep;
  state.piles.deck.cardIds = returned;
  state.rulesState = {
    ...(state.rulesState as Record<string, unknown>),
    turnPlayerId: "N",
    turnPhase: "play-or-discard",
  };
  return state;
}

const meldTheSeven = (state: GameState) =>
  stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId: "N",
    fromPileId: "N-hand",
    toPileId: "A-meld-0",
    cardId: state.piles["N-hand"].cardIds[0],
  });

/**
 * Ending a turn is a discard, and going out is the discard of the last card:
 * a seat may not meld its hand away, or it would have nothing to discard and
 * the game would stop with nobody able to move.
 */
test("a Pinnacola seat may not meld down to an empty hand", async () => {
  const result = await meldTheSeven(await northToMeld(1));
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /Keep at least one card in hand/);
});

test("a Pinnacola seat that keeps a card may meld", async () => {
  const result = await meldTheSeven(await northToMeld(2));
  assert.ok(result.valid, JSON.stringify(result));
});

/**
 * A seat that took the discard pile must meld its deepest card, and one given
 * back a joker must meld it again: taking that card back to hand afterwards
 * would let the seat discard it and skip the obligation.
 */
for (const phase of ["must-meld-deepest", "must-reuse-joker"]) {
  test(`a Pinnacola seat may not take back the card it had to meld (${phase})`, async () => {
    const state = await northToMeld(3);
    const seven = state.piles["N-hand"].cardIds[0];
    state.rulesState = {
      ...(state.rulesState as Record<string, unknown>),
      turnPhase: phase,
      mandatoryMeldCardId: seven,
    };
    const melded = await meldTheSeven(state);
    assert.ok(melded.valid, JSON.stringify(melded));
    const after = melded.state;
    const { legalIntentsForPlayer } =
      await import("../backend/src/rule-engine.js");
    assert.ok(
      !legalIntentsForPlayer(after, [], "N").some(
        (intent) =>
          intent.type === "move" &&
          intent.cardId === seven &&
          intent.toPileId === "N-hand"
      ),
      "taking it back is not offered"
    );
    const back = await stepIntent(after, [] as GameEvent[], {
      type: "move",
      gameId: after.gameId,
      playerId: "N",
      fromPileId: "A-meld-0",
      toPileId: "N-hand",
      cardId: seven,
    });
    assert.equal(back.valid, false);
  });
}
