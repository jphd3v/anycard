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
 * West, to draw, with team B's meld of three 7s on the table, a single 7 as
 * the whole discard pile and `handSize` cards of other ranks in hand.
 */
async function westToDraw(handSize: number): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("canasta", "DEAD-END-1"),
    gameId: "dead-end",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "S",
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);
  assert.equal(state.currentPlayer, "W");

  const sevens = Object.values(state.cards)
    .filter((card) => card.rank === "7")
    .map((card) => card.id);
  const plain = state.piles["W-hand"].cardIds
    .map((id) => state.cards[id])
    .filter(
      (card) =>
        !["7", "2", "3", "JOKER"].includes(card.rank) && card.suit !== "joker"
    )
    .map((card) => card.id);
  assert.ok(plain.length >= handSize, "West holds enough plain cards");
  const keep = plain.slice(0, handSize);

  const placed = new Set([...sevens.slice(0, 4), ...keep]);
  const returned: number[] = [];
  for (const pile of Object.values(state.piles)) {
    returned.push(...pile.cardIds.filter((id) => !placed.has(id)));
    pile.cardIds = [];
  }
  state.piles["B-meld-7"].cardIds = sevens.slice(0, 3);
  state.piles.discard.cardIds = [sevens[3]];
  state.piles["W-hand"].cardIds = keep;
  state.piles.deck.cardIds = returned;
  return state;
}

const takeTheSeven = (state: GameState) =>
  stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId: "W",
    fromPileId: "discard",
    toPileId: "B-meld-7",
    cardId: state.piles.discard.cardIds[0],
  });

/**
 * Taking the pile moves its top card onto a meld and the rest into hand. With
 * nothing under the top card, a seat holding one card would keep just that
 * card: without a canasta it could neither meld nor discard it (either goes
 * out), and the game would stop with nobody able to move.
 */
test("a Canasta seat may not take the discard pile down to its last card", async () => {
  const result = await takeTheSeven(await westToDraw(1));
  assert.equal(result.valid, false);
  assert.match(
    english(result.reason),
    /Keep two cards in hand until your team has a canasta/
  );
});

test("a Canasta seat that keeps two cards may take the discard pile", async () => {
  const result = await takeTheSeven(await westToDraw(2));
  assert.ok(result.valid, JSON.stringify(result));
});
