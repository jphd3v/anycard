// Expected values come from Pagat's Scopa page (its capture example, prime
// values and tie examples, and scoring rules), not from the rule module.
import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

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
  ids.map((id) => {
    const card = state.cards[id];
    return `${card.rank}${card.suit[0].toUpperCase()}`;
  });

/** One pile may be "rest": every card not named elsewhere. P1 is to move. */
async function setUp(
  piles: Partial<Record<PileId, string[] | "rest">>,
  rulesState: Record<string, unknown> = {}
): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("scopa", "SCOPA-SOURCE-1"),
    gameId: "scopa-source",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.valid);
  const state = structuredClone(started.state);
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

async function play(state: GameState, name: string, to: "capture" | "table") {
  const result = await stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: state.currentPlayer!,
    fromPileId: `${state.currentPlayer}-hand`,
    toPileId: to,
    cardId: cardId(state, name),
  });
  return result;
}

async function accepted(pending: ReturnType<typeof play>): Promise<GameState> {
  const result = await pending;
  assert.ok(result.valid, result.valid ? "" : english(result.reason));
  return result.state;
}

/** The capture buttons offered, as the card sets they name. */
const offered = (state: GameState) =>
  state.actions.cells.map((cell) => english(cell.label)).sort();

/** Pagat: "The face up cards on the table are A, 3, 4, 5, 7." */
function pagatTable(hand: string): Promise<GameState> {
  return setUp({
    "P1-hand": [hand],
    "P2-hand": ["2H"],
    table: ["AC", "3C", "4C", "5C", "7C"],
    deck: "rest",
  });
}

test("Pagat example: 'If the next player plays a 3, it captures the 3 from the table'", async () => {
  const after = await accepted(play(await pagatTable("3D"), "3D", "capture"));
  assert.deepEqual(names(after, after.piles["P1-won"].cardIds).sort(), [
    "3C",
    "3D",
  ]);
});

test("Pagat example: 'a Horse (9) captures the 4 and the 5'", async () => {
  const choosing = await accepted(
    play(await pagatTable("QD"), "QD", "capture")
  );
  // Pagat's rule "if several sets qualify, choose one" also allows A+3+5.
  assert.ok(offered(choosing).includes("4♣️ + 5♣️"), offered(choosing).join());
});

test("Pagat example: 'If the next player plays a 6 it captures the Ace and the 5'", async () => {
  const after = await accepted(play(await pagatTable("6D"), "6D", "capture"));
  assert.deepEqual(names(after, after.piles["P1-won"].cardIds).sort(), [
    "5C",
    "6D",
    "AC",
  ]);
});

test("Pagat example: 'a 5 just captures the 5 - the player is not allowed to take the Ace and the 4'", async () => {
  const after = await accepted(play(await pagatTable("5D"), "5D", "capture"));
  assert.deepEqual(names(after, after.piles["P1-won"].cardIds).sort(), [
    "5C",
    "5D",
  ]);
  assert.deepEqual(names(after, after.piles.table.cardIds).sort(), [
    "3C",
    "4C",
    "7C",
    "AC",
  ]);
});

test("Pagat example: 'a Jack (8) ... can capture either 5+3 or 4+3+A or 7+A'", async () => {
  const choosing = await accepted(
    play(await pagatTable("JD"), "JD", "capture")
  );
  assert.deepEqual(
    offered(choosing),
    ["A♣️ + 3♣️ + 4♣️", "A♣️ + 7♣️", "3♣️ + 5♣️"].sort()
  );
});

test("'If a played card captures anything, the player must make the capture'; another card may still be chosen to trail", async () => {
  const state = await setUp({
    "P1-hand": ["5D", "KD"],
    "P2-hand": ["2H"],
    table: ["5C", "AC"],
    deck: "rest",
  });
  const refusedTrail = await play(state, "5D", "table");
  assert.equal(refusedTrail.valid, false);
  const trailed = await accepted(play(state, "KD", "table"));
  assert.ok(names(trailed, trailed.piles.table.cardIds).includes("KD"));
});

test("'The next player's card cannot capture on an empty table and stays face up'", async () => {
  const state = await setUp({
    "P1-hand": ["5D", "KD"],
    "P2-hand": ["2H"],
    table: [],
    deck: "rest",
  });
  const intents = legalIntentsForPlayer(state, [], "P1");
  assert.ok(
    intents.every((i) => i.type === "move" && i.toPileId === "table"),
    "on an empty table every card trails"
  );
});

/** Ends the hand: P1 trails the last card and the table goes to `last`. */
async function endHand(
  p1: string[] | "rest",
  p2: string[] | "rest",
  last: "P1" | "P2",
  rulesState: Record<string, unknown> = {}
) {
  const state = await setUp(
    { "P1-hand": ["2H"], table: ["KH"], "P1-won": p1, "P2-won": p2 },
    { lastCapturer: last, ...rulesState }
  );
  return accepted(play(state, "2H", "table"));
}

function row(state: GameState, label: string): string[] {
  const cells = state.scoreboards[0].cells;
  const head = cells.find(
    (cell) => cell.col === 0 && english(cell.text).startsWith(label)
  );
  assert.ok(head, label);
  return [1, 2].map((col) =>
    english(cells.find((c) => c.row === head.row && c.col === col)!.text)
  );
}

test("prime values: 'Seven 21, Six 18, Ace 16, Five 15, Four 14, Three 13, Two 12, King/Horse/Queen/Jack 10'", async () => {
  // P1's best per suit: 6♦ 18, A♣ 16, 5♥ 15, 4♠ 14 = 63. The others, two to
  // King, go with them; P2 holds every Seven and the rest.
  const p1 = ["6D", "AC", "5H", "4S", "3S", "2S", "JS", "QS", "KS"];
  const after = await endHand(p1, "rest", "P2");
  assert.equal(row(after, "Primiera")[0], "63");
  const low = await endHand(["3D", "2C", "JH", "KS"], "rest", "P2");
  assert.equal(row(low, "Primiera")[0], String(13 + 12 + 10 + 10));
});

test("prime tie: 'two opponents have 7-7-6-6 ... no one scores the point'", async () => {
  const after = await endHand(["7D", "7C", "6H", "6S"], "rest", "P2");
  assert.deepEqual(row(after, "Primiera"), ["78", "78"]);
  // P2 alone scores cards and coins; settebello goes to P1.
  assert.deepEqual(row(after, "Hand total"), ["1", "2"]);
});

test("prime tie: 'one has 7-7-6-4 while the other has A-A-7-7 - no one scores the point'", async () => {
  const p2 = ["7H", "7S", "AC", "AD", "6S", "AS", "5S"];
  const after = await endHand("rest", p2, "P1");
  assert.deepEqual(row(after, "Primiera"), ["74", "74"]);
  // P1: cards, coins and settebello; nobody the prime.
  assert.deepEqual(row(after, "Hand total"), ["3", "0"]);
});

test("'Cards: 1 point to the player with the most cards. A tie scores nothing'; likewise coins", async () => {
  // 20 cards each, 5 coins each, P1 the settebello and the better prime.
  const p1 = [
    ...["7", "6", "5", "4", "3"].map((r) => r + "D"),
    ...["7", "6", "5", "4", "3"].map((r) => r + "C"),
    ...["7", "6", "5", "4", "3"].map((r) => r + "S"),
    ...["7", "6", "5"].map((r) => r + "H"),
  ];
  // With the 2♥ and K♥ from the last play, P1 has 20.
  const after = await endHand(p1, "rest", "P1");
  assert.deepEqual(row(after, "Cards"), ["20", "20"]);
  assert.deepEqual(row(after, "Coins"), ["5", "5"]);
  assert.deepEqual(row(after, "Hand total"), ["2", "0"]);
});

test("'Scopa: 1 point per sweep', added to the hand's other points", async () => {
  const after = await endHand(["7D", "7C", "6H", "6S"], "rest", "P2", {
    scopas: { P1: 2, P2: 1 },
  });
  assert.deepEqual(row(after, "Scopas"), ["2", "1"]);
  assert.deepEqual(row(after, "Hand total"), ["3", "3"]);
});

test("'Any cards left on the table after all cards are played go to the player that made the last capture'", async () => {
  const after = await endHand(["7D"], "rest", "P1");
  assert.deepEqual(row(after, "Cards")[0], "3");
});

test("'Capturing the last card(s) ... at the very end of the last deal never counts as a scopa', even by the dealer's final card", async () => {
  const state = await setUp(
    {
      "P2-hand": ["5C"],
      table: ["2C", "3C"],
      "P1-won": "rest",
    },
    { scopas: { P1: 0, P2: 0 } }
  );
  state.currentPlayer = "P2";
  const after = await accepted(play(state, "5C", "capture"));
  assert.deepEqual(row(after, "Scopas"), ["0", "0"]);
});

test("'Clearing the table with a capture scores a scopa' while cards are still to come", async () => {
  const state = await setUp(
    {
      "P1-hand": ["5D", "KD"],
      "P2-hand": ["2H"],
      table: ["2C", "3C"],
      deck: "rest",
    },
    { scopas: { P1: 0, P2: 0 } }
  );
  const after = await accepted(play(state, "5D", "capture"));
  assert.deepEqual((after.rulesState as { scopas: unknown }).scopas, {
    P1: 1,
    P2: 0,
  });
});
