// Expected values come from the Finnish section of Pagat's Nordic Casino
// page (and the Swedish capture rules it refers to), not from the rule module.
import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

type PileId = "P1-hand" | "P2-hand" | "P1-won" | "P2-won" | "table" | "deck";

const SUITS: Record<string, string> = {
  C: "clubs",
  D: "diamonds",
  H: "hearts",
  S: "spades",
};

function cardId(state: GameState, name: string): number {
  const rank = name.slice(0, -1);
  const suit = SUITS[name.slice(-1)];
  const card = Object.values(state.cards).find(
    (c) => c.rank === rank && c.suit === suit
  );
  assert.ok(card, name);
  return card.id;
}

const names = (state: GameState, ids: number[]) =>
  ids
    .map((id) => {
      const card = state.cards[id];
      return `${card.rank}${card.suit[0].toUpperCase()}`;
    })
    .sort();

const suitRange = (suit: string, ranks: string[]) =>
  ranks.map((rank) => `${rank}${suit}`);

async function started(): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("kasino", "KASINO-SOURCE-1"),
    gameId: "kasino-source",
  };
  const result = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(result.valid);
  return result.state;
}

/** One pile may be "rest": every card not named elsewhere. P1 is to move. */
async function setUp(
  piles: Partial<Record<PileId, string[] | "rest">>,
  rulesState: Record<string, unknown> = {}
): Promise<GameState> {
  const state = structuredClone(await started());
  const placed = new Set(
    Object.values(piles).flatMap((list) =>
      list === "rest" || !list ? [] : list.map((n) => cardId(state, n))
    )
  );
  const rest = Object.keys(state.cards)
    .map(Number)
    .filter((id) => !placed.has(id));
  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  for (const [pileId, list] of Object.entries(piles)) {
    state.piles[pileId].cardIds =
      list === "rest" ? rest : list!.map((n) => cardId(state, n));
  }
  Object.assign(state.rulesState as object, rulesState);
  state.currentPlayer = "P1";
  return state;
}

async function play(
  state: GameState,
  name: string,
  to: "capture" | "table"
): Promise<GameState> {
  const result = await stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: state.currentPlayer!,
    fromPileId: `${state.currentPlayer}-hand`,
    toPileId: to,
    cardId: cardId(state, name),
  });
  assert.ok(result.valid, result.valid ? "" : english(result.reason));
  return result.state;
}

/** While a capture is being picked: P1 moves a table card to Capture. */
async function pick(state: GameState, name: string): Promise<GameState> {
  const result = await stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: "P1",
    fromPileId: "table",
    toPileId: "capture",
    cardId: cardId(state, name),
  });
  assert.ok(result.valid, result.valid ? "" : english(result.reason));
  return result.state;
}

async function refusedPick(state: GameState, name: string): Promise<void> {
  const result = await stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: "P1",
    fromPileId: "table",
    toPileId: "capture",
    cardId: cardId(state, name),
  });
  assert.equal(result.valid, false, `picking ${name}`);
}

async function take(state: GameState): Promise<GameState> {
  const result = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "P1",
    action: "take",
  });
  assert.ok(result.valid, result.valid ? "" : english(result.reason));
  return result.state;
}

const rules = (state: GameState) =>
  state.rulesState as {
    scores: Record<string, number>;
    handPoints: Record<string, number>;
    sweeps: Record<string, number>;
  };

/** Mid-hand, with cards still in the deck: P1 captures from `table`. */
async function capture(hand: string, table: string[]): Promise<GameState> {
  const state = await setUp({
    "P1-hand": [hand, "3C"],
    "P2-hand": ["4H"],
    table,
    deck: "rest",
  });
  return play(state, hand, "capture");
}

const taken = (state: GameState) => names(state, state.piles["P1-won"].cardIds);
const left = (state: GameState) => names(state, state.piles.table.cardIds);

test("deal: '4 cards each and 4 to the table', then 'a further deal of 4 each' and none to the table", async () => {
  const state = await started();
  assert.equal(state.piles["P1-hand"].cardIds.length, 4);
  assert.equal(state.piles["P2-hand"].cardIds.length, 4);
  assert.equal(state.piles.table.cardIds.length, 4);
  assert.equal(state.piles.deck.cardIds.length, 52 - 12);

  const empty = await setUp({
    "P1-hand": ["9C"],
    table: ["KD"],
    deck: "rest",
  });
  const after = await play(empty, "9C", "table");
  assert.equal(after.piles["P1-hand"].cardIds.length, 4);
  assert.equal(after.piles["P2-hand"].cardIds.length, 4);
  assert.deepEqual(left(after), ["9C", "KD"]);
});

test("values: 'Kings are 13, Queens 12, Jacks 11, and 2 to 10 are face value'", async () => {
  assert.deepEqual(taken(await capture("KS", ["8H", "5D", "QC"])), [
    "5D",
    "8H",
    "KS",
  ]);
  assert.deepEqual(taken(await capture("QS", ["7H", "5D", "JC"])), [
    "5D",
    "7H",
    "QS",
  ]);
  assert.deepEqual(taken(await capture("JS", ["7H", "4D", "10C"])), [
    "4D",
    "7H",
    "JS",
  ]);
});

test("values: 'An Ace is worth 1 on the table but 14 from hand, so it cannot capture a single Ace'", async () => {
  const ace = await capture("AS", ["AH", "9D", "5C"]);
  assert.deepEqual(taken(ace), ["5C", "9D", "AS"]);
  assert.deepEqual(left(ace), ["AH"]);
  // A table Ace counts 1 towards a sum: 8 + 5 + A for the Ace's 14.
  assert.deepEqual(taken(await capture("AS", ["AH", "8D", "5C"])), [
    "5C",
    "8D",
    "AH",
    "AS",
  ]);
});

test("values: 'The small casino (2 of spades) is worth 2 on the table and 15 from hand'", async () => {
  assert.deepEqual(taken(await capture("2S", ["9D", "6C", "2H"])), [
    "2S",
    "6C",
    "9D",
  ]);
  assert.deepEqual(taken(await capture("2H", ["2S", "9D"])), ["2H", "2S"]);
});

test("values: 'The big casino (10 of diamonds) is worth 10 on the table and 16 from hand'", async () => {
  assert.deepEqual(taken(await capture("10D", ["9H", "7C", "10S"])), [
    "10D",
    "7C",
    "9H",
  ]);
  assert.deepEqual(taken(await capture("10S", ["10D", "9H"])), ["10D", "10S"]);
});

test("'There are 9, 4, 3 and 2 on the table... the player can then use the 9 to take all the cards'", async () => {
  let state = await capture("9H", ["9C", "4D", "3S", "2H"]);
  for (const card of ["9C", "4D", "3S"]) state = await pick(state, card);
  // The last card completes the capture: nothing else could join it.
  state = await pick(state, "2H");
  assert.deepEqual(taken(state), ["2H", "3S", "4D", "9C", "9H"]);
  assert.deepEqual(left(state), []);
  assert.equal(rules(state).sweeps.P1, 1);
});

test("'it is legal... to leave behind some cards or sets that could have been captured'", async () => {
  let state = await capture("9H", ["9C", "4D", "3S", "2H"]);
  state = await pick(state, "9C");
  state = await take(state);
  assert.deepEqual(taken(state), ["9C", "9H"]);
  assert.deepEqual(left(state), ["2H", "3S", "4D"]);
  assert.equal(state.currentPlayer, "P2");
});

test("'table cards are 2, 3, 5, 8 and you play a 10, you can take 2+3+5 or 2+8 but not all four cards'", async () => {
  const table = ["2H", "3S", "5D", "8C"];
  let low = await capture("10H", table);
  for (const card of ["2H", "3S", "5D"]) low = await pick(low, card);
  assert.deepEqual(taken(low), ["10H", "2H", "3S", "5D"]);
  assert.deepEqual(left(low), ["8C"]);

  let high = await capture("10H", table);
  high = await pick(high, "8C");
  high = await pick(high, "2H");
  assert.deepEqual(taken(high), ["10H", "2H", "8C"]);
  assert.deepEqual(left(high), ["3S", "5D"]);

  // "The 2 can be used in one captured set or the other, but not both."
  let both = await capture("10H", table);
  both = await pick(both, "2H");
  both = await pick(both, "8C");
  await refusedPick(both, "3S");
});

test("'Several cards or sets of cards' at once: a 7 takes 5+2 and 4+3 together", async () => {
  let state = await capture("7S", ["5H", "2D", "4C", "3D"]);
  for (const card of ["5H", "2D", "4C", "3D"]) state = await pick(state, card);
  assert.deepEqual(taken(state), ["2D", "3D", "4C", "5H", "7S"]);
});

test("Take is refused until the picked cards add up to the played card", async () => {
  let state = await capture("7S", ["5H", "2D", "4C", "3D", "6C"]);
  state = await pick(state, "5H");
  const early = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "P1",
    action: "take",
  });
  assert.equal(early.valid, false);
  // The 6 makes no set adding up to 7 with the cards on the table.
  await refusedPick(state, "6C");
});

test("'Captures are not compulsory': the card may be left on the table", async () => {
  const state = await setUp({
    "P1-hand": ["KC", "3C"],
    "P2-hand": ["4H"],
    table: ["KS"],
    deck: "rest",
  });
  const after = await play(state, "KC", "table");
  assert.deepEqual(left(after), ["KC", "KS"]);
});

test("'Each Ace: 1 point. Small casino: 1 point. Big casino: 2 points', scored as soon as captured", async () => {
  const ace = await capture("AS", ["9D", "5C"]);
  assert.equal(rules(ace).handPoints.P1, 1);
  const small = await capture("2S", ["9D", "6C"]);
  assert.equal(rules(small).handPoints.P1, 1);
  const big = await capture("10D", ["9H", "7C"]);
  assert.equal(rules(big).handPoints.P1, 2);
  const bigOnTable = await capture("10S", ["10D"]);
  assert.equal(rules(bigOnTable).handPoints.P1, 2);
});

test("a sweep scores 1: 'If all players have a sweep, they cancel (each player loses one sweep)'", async () => {
  const lastCard = {
    "P1-hand": ["9C"],
    table: ["KH"],
    "P1-won": [
      ...suitRange("S", ["A", "2", "3", "4", "5", "6"]),
      ...suitRange("C", ["2", "3", "4", "5", "6", "7", "8", "10"]),
      ...suitRange("C", ["J", "Q", "K", "A"]),
      ...suitRange("D", ["A", "2", "3", "4", "5", "6", "7", "8", "9"]),
    ],
    "P2-won": "rest" as const,
  };
  const end = (sweeps: Record<string, number>) =>
    setUp(lastCard, {
      isLastDeal: true,
      lastCapturer: "P2",
      scores: { P1: 0, P2: 0 },
      handPoints: { P1: 0, P2: 0 },
      sweeps,
    }).then((s) => play(s, "9C", "table"));
  const base = rules(await end({ P1: 0, P2: 0 })).scores;
  const one = rules(await end({ P1: 1, P2: 0 })).scores;
  assert.deepEqual(one, { P1: base.P1 + 1, P2: base.P2 });
  const level = rules(await end({ P1: 1, P2: 1 })).scores;
  assert.deepEqual(level, base);
  const twoToOne = rules(await end({ P1: 2, P2: 1 })).scores;
  assert.deepEqual(twoToOne, { P1: base.P1 + 1, P2: base.P2 });
});

test("'if any player has a score of 10 or more, there are no more points for sweeps'", async () => {
  const sweep = (scores: Record<string, number>) =>
    setUp(
      {
        "P1-hand": ["5C", "9H"],
        "P2-hand": ["4H"],
        table: ["2C", "3C"],
        deck: "rest",
      },
      { scores, handPoints: { P1: 0, P2: 0 } }
    ).then((s) => play(s, "5C", "capture"));
  assert.equal(rules(await sweep({ P1: 0, P2: 9 })).sweeps.P1, 1);
  assert.equal(rules(await sweep({ P1: 0, P2: 10 })).sweeps.P1 ?? 0, 0);
  assert.equal(rules(await sweep({ P1: 10, P2: 0 })).sweeps.P1 ?? 0, 0);
});

test("'normally 10 points per hand when there are no ties', with 'no point for the last capture'", async () => {
  // P1 ends with 27 cards and 6 spades; P2, the last capturer, takes the
  // table and has 25 cards and 7 spades.
  const state = await setUp(
    {
      "P1-hand": ["9C"],
      table: ["KH"],
      "P1-won": [
        ...suitRange("S", ["A", "2", "3", "4", "5", "6"]),
        ...suitRange("C", ["2", "3", "4", "5", "6", "7", "8", "10"]),
        ...suitRange("C", ["J", "Q", "K", "A"]),
        ...suitRange("D", ["A", "2", "3", "4", "5", "6", "7", "8", "9"]),
      ],
      "P2-won": "rest",
    },
    {
      isLastDeal: true,
      lastCapturer: "P2",
      scores: { P1: 0, P2: 0 },
      // Scored when taken: P1's three Aces and small casino, P2's Ace and
      // big casino.
      handPoints: { P1: 4, P2: 3 },
      sweeps: { P1: 0, P2: 0 },
    }
  );
  const after = await play(state, "9C", "table");
  const { scores } = rules(after);
  assert.equal(scores.P1 + scores.P2, 10);
  assert.deepEqual(scores, { P1: 4 + 1, P2: 3 + 2 });
});

test("most cards: '1 point, not awarded on a tie'", async () => {
  // 26 cards each, P2 with 7 spades; nobody scores the cards point.
  const p1 = [
    ...suitRange("S", ["A", "2", "3", "4", "5", "6"]),
    ...suitRange("C", ["2", "3", "4", "5", "6", "7", "8", "10"]),
    ...suitRange("C", ["J", "Q", "K", "A"]),
    ...suitRange("D", ["A", "2", "3", "4", "5", "6"]),
  ];
  const state = await setUp(
    { "P1-hand": ["9C"], table: ["KH"], "P1-won": p1, "P2-won": "rest" },
    {
      isLastDeal: true,
      lastCapturer: "P1",
      scores: { P1: 0, P2: 0 },
      handPoints: { P1: 0, P2: 0 },
      sweeps: { P1: 0, P2: 0 },
    }
  );
  const after = await play(state, "9C", "table");
  assert.equal(after.piles["P1-won"].cardIds.length, 26);
  assert.deepEqual(rules(after).scores, { P1: 0, P2: 2 });
});

test("the last capturer takes the cards left on the table and the Ace and casino points among them", async () => {
  const state = await setUp(
    {
      "P1-hand": ["9D"],
      table: ["2S", "10D"],
      "P1-won": [
        ...suitRange("C", ["A", "2", "3", "4", "5", "6", "7", "8", "9"]),
        ...suitRange("C", ["10", "J", "Q", "K"]),
        ...suitRange("H", ["A", "2", "3", "4", "5", "6", "7", "8", "9"]),
        ...suitRange("H", ["10", "J", "Q", "K"]),
      ],
      "P2-won": "rest",
    },
    {
      isLastDeal: true,
      lastCapturer: "P2",
      scores: { P1: 0, P2: 0 },
      handPoints: { P1: 2, P2: 2 },
      sweeps: { P1: 0, P2: 0 },
    }
  );
  const after = await play(state, "9D", "table");
  // 26 cards each: no card point. P2: two Aces, small casino 1, big casino
  // 2 and the spades 2.
  assert.deepEqual(rules(after).scores, { P1: 2, P2: 2 + 1 + 2 + 2 });
});
