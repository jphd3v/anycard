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
 * The seat to move holds only cards that can't follow the top card, and its
 * opponent holds one card without having called it. The opponent's penalty
 * draw comes first, so it takes the stock's top cards before the seat's own
 * draw; the seat still draws the card it saw on top, or the game would stop
 * with nobody able to move.
 */
test("crazy-eights: a seat can draw after the opponent missed the last-card call", async () => {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("crazy-eights", "DEAD-END-1"),
    gameId: "dead-end",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: fresh.players[0].id,
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);
  const seat = state.currentPlayer!;
  const opponent = state.players.find((p) => p.id !== seat)!.id;

  const cards = Object.values(state.cards);
  const top = cards.find((c) => c.rank === "K" && c.suit === "spades")!;
  const unplayable = cards
    .filter((c) => c.suit === "hearts" && !["K", "8"].includes(c.rank))
    .map((c) => c.id);
  const opponentCard = cards.find((c) => c.suit === "clubs" && c.rank === "5")!;
  const placed = new Set([top.id, opponentCard.id, ...unplayable.slice(0, 5)]);
  const rest: number[] = [];
  for (const pile of Object.values(state.piles)) {
    rest.push(...pile.cardIds.filter((id) => !placed.has(id)));
    pile.cardIds = [];
  }
  state.piles.discard.cardIds = [top.id];
  state.piles[`${seat}-hand`].cardIds = unplayable.slice(0, 5);
  state.piles[`${opponent}-hand`].cardIds = [opponentCard.id];
  state.piles.deck.cardIds = rest;
  Object.assign(state.rulesState as object, {
    phase: "playing",
    currentSuit: "spades",
    pendingSuitPlayer: null,
    pendingSuitNextPlayer: null,
    lastCardPending: opponent,
    drawPenalty: 0,
    drawPenaltySuit: null,
  });

  const events: GameEvent[] = [];
  const legal = legalIntentsForPlayer(state, events, seat);
  assert.ok(legal.length > 0, `${seat} has a legal move`);
  for (const intent of legal) {
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid, JSON.stringify(intent));
  }
});
