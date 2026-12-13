/**
 * Gin Rummy checked against Pagat (https://www.pagat.com/rummy/ginrummy.html):
 * every expected value comes from the source's rules.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

interface RulesState {
  phase: string;
  dealer: string;
  turnPhase: string;
  lastDrawnCardId: number | null;
  lastDrawSource: string | null;
  knockType: string;
  matchScores: Record<string, number>;
  handWins: Record<string, number>;
  matchWinner: string | null;
}

const rules = (state: GameState) => state.rulesState as RulesState;

interface Position {
  /** P1's hand after drawing (11 cards), by label. */
  p1: string[];
  /** P2's hand (10 cards). */
  p2: string[];
  /** The discard pile, oldest first. */
  discard?: string[];
  /** How many cards stay in the stock. */
  deckSize?: number;
  matchScores?: Record<string, number>;
  handWins?: Record<string, number>;
}

/** P1 to discard (or knock) in the middle of a hand laid out as `position`. */
async function build(position: Position) {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("gin-rummy", "GIN-SOURCE-1"),
    gameId: "gin-source",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.valid);
  const state = structuredClone(started.state);
  const free = new Map<string, number[]>();
  for (const card of Object.values(state.cards)) {
    free.set(card.label!, [...(free.get(card.label!) ?? []), card.id]);
  }
  const take = (labels: string[]) =>
    labels.map((label) => {
      const id = free.get(label)?.shift();
      assert.ok(id !== undefined, `a free ${label}`);
      return id;
    });
  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  state.piles["P1-hand"].cardIds = take(position.p1);
  state.piles["P2-hand"].cardIds = take(position.p2);
  state.piles.discard.cardIds = take(position.discard ?? []);
  const rest = [...free.values()].flat();
  const deckSize = position.deckSize ?? 20;
  state.piles.deck.cardIds = rest.slice(0, deckSize);
  state.piles.discard.cardIds.unshift(...rest.slice(deckSize));
  state.currentPlayer = "P1";
  const rs = rules(state);
  rs.phase = "playing";
  rs.dealer = "P2";
  rs.turnPhase = "must-discard";
  rs.lastDrawnCardId = null;
  rs.lastDrawSource = "deck";
  if (position.matchScores) rs.matchScores = position.matchScores;
  if (position.handWins) rs.handWins = position.handWins;
  return state;
}

const idOf = (state: GameState, pileId: string, label: string) => {
  const id = state.piles[pileId].cardIds.find(
    (cardId) => state.cards[cardId].label === label
  );
  assert.ok(id !== undefined, `${label} in ${pileId}`);
  return id;
};

function move(
  state: GameState,
  playerId: string,
  fromPileId: string,
  toPileId: string,
  labels: string[]
) {
  const cardIds = labels.map((label) => idOf(state, fromPileId, label));
  return stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId,
    fromPileId,
    toPileId,
    ...(cardIds.length === 1 ? { cardId: cardIds[0] } : { cardIds }),
  } as ClientIntent);
}

/** P1 lays `melds` down and discards `discard`; returns the result. */
async function knock(state: GameState, melds: string[][], discard: string) {
  let current = state;
  for (const [i, meld] of melds.entries()) {
    const laid = await move(current, "P1", "P1-hand", `P1-meld-${i + 1}`, meld);
    if (!laid.valid) return laid;
    current = laid.state;
  }
  return move(current, "P1", "P1-hand", "discard", [discard]);
}

const finish = (state: GameState) =>
  stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "P2",
    action: "finish",
  });

const ginHand = {
  p1: ["4♣", "4♦", "4♥", "4♠", "7♥", "8♥", "9♥", "J♣", "Q♣", "K♣", "2♦"],
  melds: [
    ["4♣", "4♦", "4♥", "4♠"],
    ["7♥", "8♥", "9♥"],
    ["J♣", "Q♣", "K♣"],
  ],
};

test("Gin rummy: 'A player who goes gin scores a 20-point bonus plus the opponent's deadwood count'; card values A 1, pictures 10", async () => {
  const state = await build({
    p1: ginHand.p1,
    p2: ["A♠", "5♠", "9♠", "K♦", "Q♦", "2♣", "3♥", "6♣", "8♣", "10♦"],
  });
  const result = await knock(state, ginHand.melds, "2♦");
  assert.ok(result.valid, JSON.stringify(result));
  // P2: 1 + 5 + 9 + 10 + 10 + 2 + 3 + 6 + 8 + 10 = 64
  assert.equal(rules(result.state).matchScores.P1, 20 + 64);
  assert.equal(rules(result.state).knockType, "gin");
});

test("Gin rummy: 'If the knocker went gin, the opponent may not lay off'", async () => {
  const state = await build({
    p1: ginHand.p1,
    p2: ["10♥", "6♥", "9♠", "K♦", "Q♦", "2♣", "3♥", "6♣", "8♣", "10♦"],
  });
  const result = await knock(state, ginHand.melds, "2♦");
  assert.ok(result.valid);
  assert.equal(rules(result.state).phase, "ended");
  // The 10♥ and 6♥ that would fit the hearts run still count.
  assert.equal(rules(result.state).matchScores.P1, 20 + 74);
});

test("Gin rummy: 'If the knocker's deadwood is lower, the knocker scores the difference', after the opponent lays off", async () => {
  const state = await build({
    p1: ["4♣", "4♦", "4♥", "7♥", "8♥", "9♥", "J♣", "Q♣", "K♣", "3♠", "9♦"],
    p2: ["10♥", "4♠", "K♦", "Q♦", "2♣", "3♥", "6♣", "8♣", "10♦", "A♠"],
  });
  const knocked = await knock(
    state,
    [
      ["4♣", "4♦", "4♥"],
      ["7♥", "8♥", "9♥"],
      ["J♣", "Q♣", "K♣"],
    ],
    "9♦"
  );
  assert.ok(knocked.valid, JSON.stringify(knocked));
  assert.equal(rules(knocked.state).phase, "layoff");
  // Lay off 'a fourth card of a rank, or consecutive cards of a suit'.
  const four = await move(knocked.state, "P2", "P2-hand", "P1-meld-1", ["4♠"]);
  assert.ok(four.valid, JSON.stringify(four));
  const ten = await move(four.state, "P2", "P2-hand", "P1-meld-2", ["10♥"]);
  assert.ok(ten.valid, JSON.stringify(ten));
  const done = await finish(ten.state);
  assert.ok(done.valid, JSON.stringify(done));
  // P1 3; P2 K Q 2 3 6 8 10 A = 10+10+2+3+6+8+10+1 = 50.
  assert.equal(rules(done.state).matchScores.P1, 47);
  assert.equal(rules(done.state).matchScores.P2, 0);
});

test("Gin rummy: 'Cards cannot be laid off on deadwood'", async () => {
  const state = await build({
    p1: ["4♣", "4♦", "4♥", "7♥", "8♥", "9♥", "J♣", "Q♣", "K♣", "3♠", "9♦"],
    p2: ["2♠", "4♠", "K♦", "Q♦", "2♣", "3♥", "6♣", "8♣", "10♦", "A♠"],
  });
  const knocked = await knock(
    state,
    [
      ["4♣", "4♦", "4♥"],
      ["7♥", "8♥", "9♥"],
      ["J♣", "Q♣", "K♣"],
    ],
    "9♦"
  );
  assert.ok(knocked.valid);
  const onDeadwood = await move(knocked.state, "P2", "P2-hand", "P1-hand", [
    "2♠",
  ]);
  assert.equal(onDeadwood.valid, false);
});

test("Gin rummy: 'If the knocker ... deadwood is equal to or greater than the opponent's, the knocker is undercut ... the difference plus a 10-point undercut bonus'", async () => {
  const state = await build({
    p1: ["4♣", "4♦", "4♥", "7♥", "8♥", "9♥", "J♣", "Q♣", "K♣", "8♠", "9♦"],
    p2: ["5♠", "5♦", "5♣", "A♠", "3♠", "8♣", "9♣", "10♣", "A♦", "2♥"],
  });
  const knocked = await knock(
    state,
    [
      ["4♣", "4♦", "4♥"],
      ["7♥", "8♥", "9♥"],
      ["J♣", "Q♣", "K♣"],
    ],
    "9♦"
  );
  assert.ok(knocked.valid, JSON.stringify(knocked));
  let current = knocked.state;
  for (const [i, meld] of [
    ["5♠", "5♦", "5♣"],
    ["8♣", "9♣", "10♣"],
  ].entries()) {
    const laid = await move(current, "P2", "P2-hand", `P2-meld-${i + 1}`, meld);
    assert.ok(laid.valid, JSON.stringify(laid));
    current = laid.state;
  }
  const done = await finish(current);
  assert.ok(done.valid, JSON.stringify(done));
  // P1 8; P2 A♠ 3♠ A♦ 2♥ = 7: P2 scores 8 - 7 + 10.
  assert.equal(rules(done.state).matchScores.P2, 11);
  assert.equal(rules(done.state).matchScores.P1, 0);
});

test("Gin rummy: an equal count is an undercut, scoring the opponent 10", async () => {
  const state = await build({
    p1: ["4♣", "4♦", "4♥", "7♥", "8♥", "9♥", "J♣", "Q♣", "K♣", "8♠", "9♦"],
    p2: ["5♠", "5♦", "5♣", "A♠", "4♠", "8♣", "9♣", "10♣", "A♦", "2♥"],
  });
  const knocked = await knock(
    state,
    [
      ["4♣", "4♦", "4♥"],
      ["7♥", "8♥", "9♥"],
      ["J♣", "Q♣", "K♣"],
    ],
    "9♦"
  );
  assert.ok(knocked.valid);
  let current = knocked.state;
  for (const [i, meld] of [
    ["5♠", "5♦", "5♣"],
    ["8♣", "9♣", "10♣"],
  ].entries()) {
    const laid = await move(current, "P2", "P2-hand", `P2-meld-${i + 1}`, meld);
    assert.ok(laid.valid, JSON.stringify(laid));
    current = laid.state;
  }
  const done = await finish(current);
  assert.ok(done.valid, JSON.stringify(done));
  // P1 8; P2 A♠ 4♠ A♦ 2♥ = 8.
  assert.equal(rules(done.state).matchScores.P2, 10);
});

test("Gin rummy: 'you may knock if your unmatched cards (deadwood) total 10 points or less'; 11 is refused", async () => {
  const p2 = ["5♠", "5♦", "5♣", "6♠", "7♠", "8♣", "9♣", "10♣", "A♦", "J♥"];
  const melds = [
    ["4♣", "4♦", "4♥"],
    ["7♥", "8♥", "9♥"],
  ];
  const base = ["4♣", "4♦", "4♥", "7♥", "8♥", "9♥", "2♠", "3♦", "A♣", "K♦"];
  const ten = await knock(
    await build({ p1: [...base, "4♠"], p2 }),
    melds,
    "K♦"
  );
  assert.ok(ten.valid, JSON.stringify(ten));
  const eleven = await knock(
    await build({ p1: [...base, "5♥"], p2 }),
    melds,
    "K♦"
  );
  assert.equal(eleven.valid, false);
});

test("Gin rummy: 'Aces are always low: A-2-3 is a valid sequence but A-K-Q is not'", async () => {
  const low = await build({
    p1: ["A♥", "2♥", "3♥", ...ginHand.p1.slice(0, 7), "9♠"],
    p2: ["5♠", "5♦", "5♣", "6♠", "7♠", "8♣", "9♣", "10♣", "A♦", "J♥"],
  });
  const ok = await move(low, "P1", "P1-hand", "P1-meld-1", ["A♥", "2♥", "3♥"]);
  assert.ok(ok.valid, JSON.stringify(ok));
  const high = await build({
    p1: ["Q♥", "K♥", "A♥", ...ginHand.p1.slice(0, 7), "2♠"],
    p2: ["5♠", "5♦", "5♣", "6♠", "7♠", "8♣", "9♣", "10♣", "A♦", "J♥"],
  });
  const bad = await knock(
    high,
    [
      ["Q♥", "K♥", "A♥"],
      ["4♣", "4♦", "4♥", "4♠"],
      ["7♥", "8♥", "9♥"],
    ],
    "2♠"
  );
  assert.equal(bad.valid, false);
});

test("Gin rummy: 'If you took the top discard, you must discard a different card'", async () => {
  const state = await build({
    p1: ginHand.p1.slice(0, 10),
    p2: ["5♠", "5♦", "5♣", "6♠", "7♠", "8♣", "9♣", "10♣", "A♦", "J♥"],
    discard: ["K♠"],
  });
  rules(state).turnPhase = "must-draw";
  const taken = await move(state, "P1", "discard", "P1-hand", ["K♠"]);
  assert.ok(taken.valid, JSON.stringify(taken));
  const back = await move(taken.state, "P1", "P1-hand", "discard", ["K♠"]);
  assert.equal(back.valid, false);
  const other = await move(taken.state, "P1", "P1-hand", "discard", ["7♥"]);
  assert.ok(other.valid, JSON.stringify(other));
});

test("Gin rummy: 'the player who took the third-last card must discard without knocking. The hand is then cancelled'", async () => {
  const state = await build({
    p1: ginHand.p1,
    p2: ["5♠", "5♦", "5♣", "6♠", "7♠", "8♣", "9♣", "10♣", "A♦", "J♥"],
    deckSize: 2,
  });
  const gin = await knock(state, ginHand.melds, "2♦");
  assert.equal(gin.valid, false);
  const plain = await move(state, "P1", "P1-hand", "discard", ["2♦"]);
  assert.ok(plain.valid, JSON.stringify(plain));
  assert.equal(rules(plain.state).knockType, "blocked");
  assert.deepEqual(rules(plain.state).matchScores, { P1: 0, P2: 0 });
});

test("Gin rummy: 'Deals continue until a player's cumulative score reaches 100 or more'; game bonus 100, box 20 per hand won", async () => {
  const state = await build({
    p1: ginHand.p1,
    p2: ["A♠", "5♠", "9♠", "K♦", "Q♦", "2♣", "3♥", "6♣", "8♣", "10♦"],
    matchScores: { P1: 20, P2: 30 },
    handWins: { P1: 1, P2: 2 },
  });
  const result = await knock(state, ginHand.melds, "2♦");
  assert.ok(result.valid);
  const after = result.state;
  assert.equal(rules(after).matchScores.P1, 104);
  assert.equal(rules(after).matchWinner, "P1");
  assert.equal(after.winner, "P1");
});
