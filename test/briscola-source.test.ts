// Expected values come from Pagat's Briscola page
// (https://www.pagat.com/aceten/briscola.html), not from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameEvent, GameState } from "../shared/schemas.js";
import { configureGameData } from "../backend/src/game-data.js";
import { fsGameData } from "../backend/src/game-data-fs.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { stepIntent } from "./integration/runner/validate.js";

configureGameData(fsGameData);

const POINTS: Record<string, number> = { A: 11, "3": 10, K: 4, Q: 3, J: 2 };

async function dealt() {
  const state: GameState = {
    ...loadAndValidateGameConfig("briscola", "BRISCOLA-SOURCE"),
    gameId: "briscola-source",
  };
  const stepped = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(stepped.valid);
  return { state: stepped.state, events: stepped.engineEvents };
}

/** "5c", "Ad": rank then suit letter. */
function cardId(state: GameState, code: string): number {
  const suit = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" }[
    code.slice(-1)
  ];
  const entry = Object.entries(state.cards).find(
    ([, card]) => card.rank === code.slice(0, -1) && card.suit === suit
  );
  assert.ok(entry, `card ${code}`);
  return Number(entry[0]);
}

/**
 * Pagat's examples have the 4 of spades turned up as Briscola. A (P1) leads
 * `lead`, B (P2) answers `answer`; returns who took the trick.
 */
async function trick(lead: string, answer: string) {
  const { state: base, events } = await dealt();
  const piles = structuredClone(base.piles);
  for (const pile of Object.values(piles)) pile.cardIds = [];
  const p1 = [lead, "6c", "6d"].map((c) => cardId(base, c));
  const p2 = [answer, "7c", "7d"].map((c) => cardId(base, c));
  const briscola = cardId(base, "4s");
  const used = new Set([...p1, ...p2, briscola]);
  piles["P1-hand"].cardIds = p1;
  piles["P2-hand"].cardIds = p2;
  piles.briscola.cardIds = [briscola];
  piles.deck.cardIds = Object.keys(base.cards)
    .map(Number)
    .filter((id) => !used.has(id));
  let state: GameState = {
    ...base,
    piles,
    currentPlayer: "P1",
    rulesState: { ...(base.rulesState as object), briscolaSuit: "spades" },
  };
  const all: GameEvent[] = [...events];
  for (const [player, code] of [
    ["P1", lead],
    ["P2", answer],
  ]) {
    const stepped = await stepIntent(state, all, {
      type: "move",
      gameId: state.gameId,
      playerId: player,
      fromPileId: `${player}-hand`,
      toPileId: "trick",
      cardId: cardId(state, code),
    });
    assert.ok(stepped.valid, `${player} plays ${code}`);
    all.push(...stepped.engineEvents);
    state = stepped.state;
  }
  const taker = state.piles["P1-won"].cardIds.length > 0 ? "A" : "B";
  return { taker, state };
}

test("A leads 5 of clubs, B plays Ace of clubs: B takes the trick", async () => {
  assert.equal((await trick("5c", "Ac")).taker, "B");
});

test("A leads 5 of hearts, B plays King of clubs: A takes the trick", async () => {
  assert.equal((await trick("5h", "Kc")).taker, "A");
});

test("A leads Ace of diamonds, B plays 6 of spades (trump): B takes the trick", async () => {
  assert.equal((await trick("Ad", "6s")).taker, "B");
});

test("Ranking A 3 K Q J 7 6 5 4 2: a 3 beats the King, a 2 loses to the 4", async () => {
  assert.equal((await trick("Kh", "3h")).taker, "B");
  assert.equal((await trick("4h", "2h")).taker, "A");
  assert.equal((await trick("Js", "Qs")).taker, "B", "both trumps: higher");
});

test("The trick winner draws first and leads the next trick", async () => {
  const { state } = await trick("5c", "Ac");
  assert.equal(state.currentPlayer, "P2");
  assert.equal(state.piles["P1-hand"].cardIds.length, 3);
  assert.equal(state.piles["P2-hand"].cardIds.length, 3);
});

test("Ace 11, 3 10, King 4, Queen 3, Jack 2, others 0: 120 points in the 40-card pack", async () => {
  const { state } = await dealt();
  const cards = Object.values(state.cards);
  assert.equal(cards.length, 40);
  assert.deepEqual([...new Set(cards.map((card) => card.rank))].sort(), [
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "A",
    "J",
    "K",
    "Q",
  ]);
  const total = cards.reduce((sum, card) => sum + (POINTS[card.rank] ?? 0), 0);
  assert.equal(total, 120);
});

test("Three cards each are dealt and the next card is turned up as the Briscola", async () => {
  const { state } = await dealt();
  assert.equal(state.piles["P1-hand"].cardIds.length, 3);
  assert.equal(state.piles["P2-hand"].cardIds.length, 3);
  assert.equal(state.piles.briscola.cardIds.length, 1);
  const turned = state.cards[state.piles.briscola.cardIds[0]];
  assert.equal(
    (state.rulesState as { briscolaSuit: string }).briscolaSuit,
    turned.suit
  );
  assert.equal(state.piles.deck.cardIds.length, 33);
});
