import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

// Golf positions from the rules text, set up directly on the table.

const RANKS = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
];
const SUITS = ["c", "d", "h", "s"];
const POSITIONS = ["near-left", "near-right", "far-left", "far-right"];

/** Card id of e.g. "7h" or "10s" in the Golf deck. */
function id(card: string): number {
  const suit = SUITS.indexOf(card.slice(-1));
  const rank = RANKS.indexOf(card.slice(0, -1));
  assert.ok(suit >= 0 && rank >= 0, card);
  return suit * 13 + rank + 1;
}
const ids = (cards: string) => (cards ? cards.split(" ").map(id) : []);

type RulesState = {
  phase: string;
  hasDealt: boolean;
  dealNumber: number;
  dealerIndex: number;
  knockedBy: string | null;
  scores: Record<string, number>;
  lastHandScores: Record<string, number>;
};
const rules = (state: GameState) => state.rulesState as RulesState;

/** The first play-phase position of a seeded game, reached by legal moves. */
async function playPhase(): Promise<GameState> {
  let state: GameState = {
    ...loadAndValidateGameConfig("golf", "GOLF-TABLE-1"),
    gameId: "table",
  };
  const events: GameEvent[] = [];
  for (let moves = 0; moves < 10; moves += 1) {
    if (rules(state).phase === "play") return structuredClone(state);
    const seat = state.currentPlayer ?? state.players[0].id;
    const [intent] = legalIntentsForPlayer(state, events, seat);
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid);
    events.push(...result.engineEvents);
    state = result.state;
  }
  throw new Error("no play phase reached");
}

/**
 * A play-phase table: each layout is four cards in the order near-left,
 * near-right, far-left, far-right; the last stock card is the top.
 */
async function table(options: {
  P1: string;
  P2: string;
  deck: string;
  discard: string;
  current: string;
  rulesState?: Partial<RulesState>;
}): Promise<GameState> {
  const state = await playPhase();
  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  for (const seat of ["P1", "P2"] as const) {
    ids(options[seat]).forEach((cardId, index) => {
      state.piles[`${seat}-${POSITIONS[index]}`].cardIds = [cardId];
    });
  }
  state.piles.deck.cardIds = ids(options.deck);
  state.piles.discard.cardIds = ids(options.discard);
  const placed = new Set(
    Object.values(state.piles).flatMap((pile) => pile.cardIds)
  );
  // The other cards lie under the discard pile, so the stock holds exactly
  // the cards the test names.
  state.piles.discard.cardIds = [
    ...Object.keys(state.cards)
      .map(Number)
      .filter((cardId) => !placed.has(cardId)),
    ...state.piles.discard.cardIds,
  ];
  state.currentPlayer = options.current;
  state.rulesState = { ...rules(state), ...options.rulesState };
  return state;
}

function move(
  state: GameState,
  from: string,
  to: string,
  card: string
): ClientIntent {
  return {
    type: "move",
    gameId: state.gameId,
    playerId: state.currentPlayer!,
    fromPileId: from,
    toPileId: to,
    cardId: id(card),
  };
}
const knock = (state: GameState, playerId = state.currentPlayer!) =>
  ({
    type: "action",
    gameId: state.gameId,
    playerId,
    action: "knock",
  }) as ClientIntent;

async function play(state: GameState, intent: ClientIntent) {
  const result = await stepIntent(state, [], intent);
  assert.ok(
    result.valid,
    `${JSON.stringify(intent)}: ${JSON.stringify(!result.valid && result.reason)}`
  );
  return result.state;
}

async function refused(state: GameState, intent: ClientIntent, reason: string) {
  const result = await stepIntent(state, [], intent);
  assert.equal(result.valid, false, JSON.stringify(intent));
  const said = JSON.stringify(result.reason);
  assert.ok(said.includes(reason), `${said} names ${reason}`);
}

const LAYOUTS = { P1: "Ac Kc Jc Qc", P2: "2d 5d 9d 10d" };

test("after Ready the two nearest cards are hidden again", async () => {
  const state = await playPhase();
  for (const seat of ["P1", "P2"]) {
    for (const position of POSITIONS) {
      assert.equal(state.piles[`${seat}-${position}`].visibility, "hidden");
    }
  }
});

test("only one player may knock in a hand", async () => {
  let state = await table({
    ...LAYOUTS,
    deck: "3s 4s 5s",
    discard: "6s",
    current: "P1",
  });
  state = await play(state, knock(state));
  assert.equal(rules(state).knockedBy, "P1");
  assert.equal(state.currentPlayer, "P2");
  await refused(state, knock(state), "already knocked");
});

test("a stock card replaces a layout card, which goes face up to the discard pile", async () => {
  let state = await table({
    ...LAYOUTS,
    deck: "3s 4s 7s",
    discard: "6s",
    current: "P1",
  });
  state = await play(state, move(state, "deck", "P1-draw", "7s"));
  state = await play(state, move(state, "P1-draw", "P1-near-left", "7s"));
  assert.deepEqual(state.piles["P1-near-left"].cardIds, ids("7s"));
  assert.equal(state.piles.discard.cardIds.at(-1), id("Ac"));
  assert.equal(state.currentPlayer, "P2");
});

test("taking the last stock card ends the hand and scores A 1, 2-10 face value, J and Q 10, K 0", async () => {
  let state = await table({
    ...LAYOUTS,
    deck: "7s",
    discard: "6s",
    current: "P1",
    rulesState: { dealNumber: 3, scores: { P1: 4, P2: 9 } },
  });
  state = await play(state, move(state, "deck", "P1-draw", "7s"));
  state = await play(state, move(state, "P1-draw", "discard", "7s"));
  assert.equal(state.piles.deck.cardIds.length, 0);
  assert.equal(rules(state).phase, "deal");
  assert.equal(rules(state).hasDealt, false);
  assert.equal(state.currentPlayer, null);
  assert.deepEqual(rules(state).lastHandScores, { P1: 21, P2: 26 });
  assert.deepEqual(rules(state).scores, { P1: 25, P2: 35 });
  assert.equal(state.winner, null);
  for (const position of POSITIONS) {
    assert.equal(state.piles[`P2-${position}`].visibility, "public");
  }
});

test("after the ninth deal the lowest total wins", async () => {
  let state = await table({
    ...LAYOUTS,
    deck: "3s 4s",
    discard: "6s",
    current: "P2",
    rulesState: { dealNumber: 9, scores: { P1: 40, P2: 30 } },
  });
  state = await play(state, knock(state));
  state = await play(state, move(state, "discard", "P1-draw", "6s"));
  state = await play(state, move(state, "P1-draw", "P1-far-left", "6s"));
  assert.deepEqual(rules(state).lastHandScores, { P1: 17, P2: 26 });
  assert.deepEqual(rules(state).scores, { P1: 57, P2: 56 });
  assert.equal(state.winner, "P2");
  assert.deepEqual(state.outcome, { kind: "won", winners: ["P2"] });
  assert.equal(state.currentPlayer, null);
  await refused(
    state,
    {
      type: "action",
      gameId: state.gameId,
      playerId: "P1",
      action: "start-game",
    },
    "over"
  );
});

test("equal totals after the ninth deal are a tie", async () => {
  let state = await table({
    ...LAYOUTS,
    deck: "3s 4s",
    discard: "6s",
    current: "P2",
    rulesState: { dealNumber: 9, scores: { P1: 35, P2: 30 } },
  });
  state = await play(state, knock(state));
  state = await play(state, move(state, "deck", "P1-draw", "4s"));
  state = await play(state, move(state, "P1-draw", "discard", "4s"));
  assert.deepEqual(rules(state).scores, { P1: 56, P2: 56 });
  assert.equal(state.winner, null);
  assert.deepEqual(state.outcome, { kind: "tie" });
});

test("no tenth deal is dealt", async () => {
  const state = await table({
    ...LAYOUTS,
    deck: "3s 4s",
    discard: "6s",
    current: "P1",
    rulesState: { dealNumber: 9, phase: "deal", hasDealt: false },
  });
  state.currentPlayer = null;
  await refused(
    state,
    {
      type: "action",
      gameId: state.gameId,
      playerId: "P1",
      action: "start-game",
    },
    "nine deals"
  );
});

test("Pagat: 'The dealer deals four cards to each player', the next card starts the discard pile and the player to the dealer's left begins", async () => {
  let state: GameState = {
    ...loadAndValidateGameConfig("golf", "GOLF-TABLE-1"),
    gameId: "table",
  };
  state = await play(state, {
    type: "action",
    gameId: state.gameId,
    playerId: "P1",
    action: "start-game",
  });
  for (const seat of ["P1", "P2"]) {
    for (const position of POSITIONS) {
      assert.equal(state.piles[`${seat}-${position}`].cardIds.length, 1);
    }
    // "each player may look once at the two nearest cards"
    assert.equal(state.piles[`${seat}-near-left`].visibility, "owner");
    assert.equal(state.piles[`${seat}-near-right`].visibility, "owner");
    assert.equal(state.piles[`${seat}-far-left`].visibility, "hidden");
    assert.equal(state.piles[`${seat}-far-right`].visibility, "hidden");
  }
  assert.equal(state.piles.discard.cardIds.length, 1);
  assert.equal(state.piles.deck.cardIds.length, 52 - 8 - 1);
  assert.equal(state.currentPlayer, "P2");
});

test("Pagat: the deal passes on, so the player to the next dealer's left begins the next deal", async () => {
  const state = await table({
    ...LAYOUTS,
    deck: "3s 4s",
    discard: "6s",
    current: "P1",
    rulesState: {
      dealNumber: 1,
      phase: "deal",
      hasDealt: false,
      dealerIndex: 1,
    },
  });
  state.currentPlayer = null;
  const dealt = await play(state, {
    type: "action",
    gameId: state.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.equal(dealt.currentPlayer, "P1");
});

test("Pagat: 'If you take the discard, you must use it in your layout'", async () => {
  let state = await table({
    ...LAYOUTS,
    deck: "3s 4s",
    discard: "6s",
    current: "P1",
  });
  state = await play(state, move(state, "discard", "P1-draw", "6s"));
  await refused(state, move(state, "P1-draw", "discard", "6s"), "swapped");
  await refused(state, knock(state), "First use the card you took");
  state = await play(state, move(state, "P1-draw", "P1-far-right", "6s"));
  assert.deepEqual(state.piles["P1-far-right"].cardIds, ids("6s"));
  assert.equal(state.piles.discard.cardIds.at(-1), id("Qc"));
});

test("Pagat: a card drawn from the stock may be discarded, leaving the layout unchanged", async () => {
  let state = await table({
    ...LAYOUTS,
    deck: "3s 4s",
    discard: "6s",
    current: "P1",
  });
  state = await play(state, move(state, "deck", "P1-draw", "4s"));
  state = await play(state, move(state, "P1-draw", "discard", "4s"));
  assert.deepEqual(
    POSITIONS.map((position) => state.piles[`P1-${position}`].cardIds[0]),
    ids(LAYOUTS.P1)
  );
  assert.equal(state.piles.discard.cardIds.at(-1), id("4s"));
  assert.equal(state.currentPlayer, "P2");
});

test("Pagat: 'A player who knocks takes no other action', and knocking comes instead of drawing", async () => {
  let state = await table({
    ...LAYOUTS,
    deck: "3s 4s",
    discard: "6s",
    current: "P1",
  });
  const drawn = await play(state, move(state, "deck", "P1-draw", "4s"));
  await refused(drawn, knock(drawn), "First use the card you took");
  state = await play(state, knock(state));
  assert.equal(state.currentPlayer, "P2");
  await refused(
    state,
    { ...move(state, "deck", "P1-draw", "4s"), playerId: "P1" },
    "turn"
  );
});

test("Pagat: after a knock each other player has one final turn, then the hand is scored", async () => {
  let state = await table({
    ...LAYOUTS,
    deck: "3s 4s",
    discard: "6s",
    current: "P1",
    rulesState: { dealNumber: 2, scores: { P1: 10, P2: 20 } },
  });
  state = await play(state, knock(state));
  state = await play(state, move(state, "deck", "P2-draw", "4s"));
  state = await play(state, move(state, "P2-draw", "P2-far-right", "4s"));
  assert.equal(rules(state).phase, "deal");
  assert.equal(state.currentPlayer, null);
  // P1: A K J Q = 1 + 0 + 10 + 10; P2: 2 5 9 4 = 20.
  assert.deepEqual(rules(state).lastHandScores, { P1: 21, P2: 20 });
  assert.deepEqual(rules(state).scores, { P1: 31, P2: 40 });
});
