// Expected values come from the Finnish Wikipedia "Ristiseiska" article's
// main rules (Säännöt), not from the rule module.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

type PileId =
  | "P1-hand"
  | "P2-hand"
  | "P3-hand"
  | "clubs-table"
  | "diamonds-table"
  | "hearts-table"
  | "spades-table";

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

const run = (suit: string, ranks: string[]) => ranks.map((r) => `${r}${suit}`);

async function deal(seed: string): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("ristiseiska", seed),
    gameId: "ristiseiska-source",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.valid);
  return started.state;
}

/** One pile may be "rest": every card not named elsewhere. P1 is to move. */
async function setUp(
  piles: Partial<Record<PileId, string[] | "rest">>
): Promise<GameState> {
  const state = structuredClone(await deal("RISTISEISKA-SOURCE-1"));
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
  state.currentPlayer = "P1";
  return state;
}

function play(state: GameState, name: string) {
  return stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: "P1",
    fromPileId: "P1-hand",
    toPileId: `${SUITS[name.slice(-1)]}-table`,
    cardId: cardId(state, name),
  });
}

async function fits(state: GameState, name: string): Promise<boolean> {
  return (await play(state, name)).valid;
}

test("'the deck is dealt to the last card, one at a time, to all players': 52 cards, 18/17/17", async () => {
  for (const seed of ["SRC-DEAL-1", "SRC-DEAL-2", "SRC-DEAL-3"]) {
    const state = await deal(seed);
    const sizes = ["P1", "P2", "P3"].map(
      (p) => state.piles[`${p}-hand`].cardIds!.length
    );
    assert.equal(
      sizes.reduce((a, b) => a + b, 0),
      52
    );
    assert.deepEqual([...sizes].sort(), [17, 17, 18]);
  }
});

test("'the seven of clubs starts the game': its holder moves first and may only play it", async () => {
  for (const seed of ["SRC-START-1", "SRC-START-2", "SRC-START-3"]) {
    const state = await deal(seed);
    const sevenC = cardId(state, "7C");
    const holder = ["P1", "P2", "P3"].find((p) =>
      state.piles[`${p}-hand`].cardIds!.includes(sevenC)
    );
    assert.equal(state.currentPlayer, holder);
    const legal = legalIntentsForPlayer(state, [], holder!);
    assert.deepEqual(
      legal.map((i) => (i.type === "move" ? i.cardId : i.type)),
      [sevenC]
    );
  }
});

test("before the 7♣ no other 7 may open its suit; after it, other 7s and the 6♣ fit", async () => {
  const before = await setUp({
    "P1-hand": ["7H", "6C"],
    "P2-hand": ["7C"],
    "P3-hand": "rest",
  });
  assert.equal(await fits(before, "7H"), false);
  const after = await setUp({
    "clubs-table": ["7C"],
    "P1-hand": ["7H", "6C", "8C"],
    "P2-hand": ["2S"],
    "P3-hand": "rest",
  });
  assert.equal(await fits(after, "7H"), true);
  assert.equal(await fits(after, "6C"), true);
});

test("'first the six, then the eight; only then the other cards of that suit'", async () => {
  const onlySeven = await setUp({
    "clubs-table": ["7C"],
    "hearts-table": ["7H"],
    "P1-hand": ["8H", "6H", "5H", "9H"],
    "P2-hand": ["2S"],
    "P3-hand": "rest",
  });
  assert.equal(await fits(onlySeven, "8H"), false);
  assert.equal(await fits(onlySeven, "5H"), false);
  assert.equal(await fits(onlySeven, "9H"), false);
  assert.equal(await fits(onlySeven, "6H"), true);

  const sixDown = await setUp({
    "clubs-table": ["7C"],
    "hearts-table": run("H", ["7", "6"]),
    "P1-hand": ["8H", "5H", "9H"],
    "P2-hand": ["2S"],
    "P3-hand": "rest",
  });
  assert.equal(await fits(sixDown, "5H"), false);
  assert.equal(await fits(sixDown, "9H"), false);
  assert.equal(await fits(sixDown, "8H"), true);

  const both = await setUp({
    "clubs-table": ["7C"],
    "hearts-table": run("H", ["7", "6", "8"]),
    "P1-hand": ["5H", "9H"],
    "P2-hand": ["2S"],
    "P3-hand": "rest",
  });
  assert.equal(await fits(both, "5H"), true);
  assert.equal(await fits(both, "9H"), true);
});

test("'below the seven, six down to two; above it, eight up to king', in rank order", async () => {
  const state = await setUp({
    "clubs-table": ["7C"],
    "spades-table": run("S", ["7", "6", "8", "5", "9"]),
    "P1-hand": ["3S", "4S", "JS", "10S"],
    "P2-hand": ["2H"],
    "P3-hand": "rest",
  });
  assert.equal(await fits(state, "3S"), false, "no gap below the 5");
  assert.equal(await fits(state, "JS"), false, "no gap above the 9");
  assert.equal(await fits(state, "4S"), true);
  assert.equal(await fits(state, "10S"), true);
});

function choose(state: GameState, action: "ace-low" | "ace-high") {
  return stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: state.currentPlayer!,
    action,
  });
}

const diamondsToQueen = run("D", [
  "7",
  "6",
  "8",
  "5",
  "4",
  "3",
  "9",
  "10",
  "J",
  "Q",
]);

test("'whoever first finishes with a two or a king gets to choose which end the ace goes on'", async () => {
  const open = await setUp({
    "clubs-table": ["7C"],
    "diamonds-table": diamondsToQueen,
    "P1-hand": ["AD", "2D", "9S"],
    "P2-hand": ["KD"],
    "P3-hand": "rest",
  });
  // No end is finished yet: the Ace waits.
  assert.equal(await fits(open, "AD"), false);
  const afterTwo = await play(open, "2D");
  assert.ok(afterTwo.valid);
  // P1, who finished the low end, chooses before the turn passes.
  assert.equal(afterTwo.state.currentPlayer, "P1");
  assert.deepEqual(
    legalIntentsForPlayer(afterTwo.state, [], "P1").map((intent) =>
      intent.type === "action" ? intent.action : intent.type
    ),
    ["ace-low", "ace-high"]
  );
  assert.deepEqual(
    afterTwo.state.actions.cells.map((cell) => [cell.id, cell.enabled]),
    [
      ["ace-low", true],
      ["ace-high", true],
    ]
  );
  assert.equal(afterTwo.state.actions.rows, 1);

  const low = await choose(afterTwo.state, "ace-low");
  assert.ok(low.valid);
  assert.equal(low.state.currentPlayer, "P3");
  const lowAgain = structuredClone(low.state);
  lowAgain.currentPlayer = "P1";
  assert.equal(await fits(lowAgain, "AD"), true);

  // Put at the King's end, the Ace waits for the King although the 2 is down.
  const high = await choose(afterTwo.state, "ace-high");
  assert.ok(high.valid);
  const highAgain = structuredClone(high.state);
  highAgain.currentPlayer = "P1";
  assert.equal(await fits(highAgain, "AD"), false);
});

test("the King finishing the first end lets its player put the Ace after the 2 instead", async () => {
  const state = await setUp({
    "clubs-table": ["7C"],
    "diamonds-table": run("D", ["7", "6", "8", "5", "4", "3", "9", "10", "J"]),
    "P1-hand": ["QD", "KD", "AD", "9S"],
    "P2-hand": ["2D", "9H"],
    "P3-hand": "rest",
  });
  const queen = await play(state, "QD");
  assert.ok(queen.valid);
  const atKing = structuredClone(queen.state);
  atKing.currentPlayer = "P1";
  const king = await play(atKing, "KD");
  assert.ok(king.valid);
  const low = await choose(king.state, "ace-low");
  assert.ok(low.valid);
  const after = structuredClone(low.state);
  after.currentPlayer = "P1";
  assert.equal(await fits(after, "AD"), false);
  // Once the 2 completes the other end, no second choice is asked.
  const p2 = structuredClone(low.state);
  p2.currentPlayer = "P2";
  const two = await stepIntent(p2, [], {
    type: "move",
    gameId: p2.gameId,
    playerId: "P2",
    fromPileId: "P2-hand",
    toPileId: "diamonds-table",
    cardId: cardId(p2, "2D"),
  });
  assert.ok(two.valid);
  assert.notEqual(two.state.currentPlayer, "P2");
  const end = structuredClone(two.state);
  end.currentPlayer = "P1";
  assert.equal(await fits(end, "AD"), true);
});

test("'the winner is the first to get all cards out of hand': the game ends at once", async () => {
  const state = await setUp({
    "clubs-table": ["7C"],
    "P1-hand": ["6C"],
    "P2-hand": ["8C", "2S"],
    "P3-hand": "rest",
  });
  const result = await play(state, "6C");
  assert.ok(result.valid);
  assert.equal(result.state.winner, "P1");
  assert.equal(result.state.currentPlayer, null);
  assert.deepEqual(legalIntentsForPlayer(result.state, [], "P2"), []);
  const late = await stepIntent(result.state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: "P2",
    fromPileId: "P2-hand",
    toPileId: "clubs-table",
    cardId: cardId(state, "8C"),
  });
  assert.equal(late.valid, false, "no card is played after the game ends");
});
