import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";
import { english } from "../shared/phrase.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { findMoveLabel } from "../backend/src/move-labels.js";
import "../backend/src/game-data-fs.js";

/** A dealt-out table with one deck card moved into `pileId`. */
function withDeckCardIn(pileId: string): { state: GameState; cardId: number } {
  const start = loadAndValidateGameConfig("crazy-eights", "MOVE-LABELS");
  const [cardId, ...rest] = start.piles.deck.cardIds;
  const state: GameState = {
    ...start,
    piles: {
      ...start.piles,
      deck: { ...start.piles.deck, cardIds: rest },
      [pileId]: {
        ...start.piles[pileId],
        cardIds: [...start.piles[pileId].cardIds, cardId],
      },
    },
  };
  return { state, cardId };
}

function drawBy(state: GameState, cardId: number): ClientIntent {
  return {
    type: "move",
    gameId: state.gameId,
    playerId: "P1",
    fromPileId: "deck",
    toPileId: "P1-hand",
    cardId,
  };
}

const text = (label: ReturnType<typeof findMoveLabel>) =>
  typeof label === "string" ? label : english(label);

test("a drawn card is named to the player whose hand it reached", () => {
  const { state, cardId } = withDeckCardIn("P1-hand");
  const label = text(findMoveLabel(state, drawBy(state, cardId), "P1"));
  assert.equal(label, state.cards[cardId].label);
});

test("a card the rules sent elsewhere is not named to the player who drew", () => {
  // The rules may move the named card somewhere else, such as a penalty
  // draw into another hand that runs first.
  const { state, cardId } = withDeckCardIn("P2-hand");
  const intent = drawBy(state, cardId);
  assert.equal(text(findMoveLabel(state, intent, "P1")), "Draw a card");
  assert.equal(
    text(findMoveLabel(state, intent, "P2")),
    state.cards[cardId].label
  );
});
