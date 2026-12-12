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

/** Card id by short name: "7C" is the Seven of clubs. */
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

/**
 * Exactly one pile is "rest": the cards not named elsewhere. Piles left out
 * are empty. P1 is to move.
 */
async function setUp(
  piles: Partial<Record<PileId, string[] | "rest">>
): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("ristiseiska", "RISTISEISKA-PLAY-1"),
    gameId: "ristiseiska-play",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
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
  state.currentPlayer = "P1";
  return state;
}

function play(state: GameState, name: string) {
  const suit = SUITS[name.slice(-1)];
  return stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: "P1",
    fromPileId: "P1-hand",
    toPileId: `${suit}-table`,
    cardId: cardId(state, name),
  });
}

function pass(state: GameState) {
  return stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "P1",
    action: "pass",
  });
}

test("the 5 waits for the 8 of its suit, as the 6 comes first, then the 8", async () => {
  const before8 = await setUp({
    "clubs-table": ["7C"],
    "hearts-table": run("H", ["7", "6"]),
    "P1-hand": ["5H", "2S"],
    "P2-hand": ["8H"],
    "P3-hand": "rest",
  });
  assert.equal((await play(before8, "5H")).valid, false);

  const after8 = await setUp({
    "clubs-table": ["7C"],
    "hearts-table": run("H", ["7", "6", "8"]),
    "P1-hand": ["5H", "9H"],
    "P2-hand": ["2S"],
    "P3-hand": "rest",
  });
  assert.equal((await play(after8, "5H")).valid, true);
  assert.equal((await play(after8, "9H")).valid, true);
});

test("the Ace goes on as soon as either end of its suit is complete", async () => {
  const lowEnd = await setUp({
    "clubs-table": ["7C"],
    "hearts-table": run("H", ["7", "6", "8", "5", "4", "3", "2"]),
    "P1-hand": ["AH", "2S"],
    "P2-hand": ["9H"],
    "P3-hand": "rest",
  });
  assert.equal((await play(lowEnd, "AH")).valid, true);

  const highEnd = await setUp({
    "clubs-table": ["7C"],
    "hearts-table": run("H", ["7", "6", "8", "9", "10", "J", "Q", "K"]),
    "P1-hand": ["AH", "2S"],
    "P2-hand": ["5H"],
    "P3-hand": "rest",
  });
  assert.equal((await play(highEnd, "AH")).valid, true);

  const neither = await setUp({
    "clubs-table": ["7C"],
    "hearts-table": run("H", ["7", "6", "8", "5", "9", "10", "J", "Q"]),
    "P1-hand": ["AH", "2S"],
    "P2-hand": ["KH"],
    "P3-hand": "rest",
  });
  assert.equal((await play(neither, "AH")).valid, false);
});

test("a player who cannot play passes and keeps the same hand", async () => {
  const state = await setUp({
    "clubs-table": ["7C"],
    "P1-hand": ["2S", "3S"],
    "P2-hand": ["7S"],
    "P3-hand": "rest",
  });
  const legal = legalIntentsForPlayer(state, [], "P1");
  assert.deepEqual(
    legal.map((i) => i.type),
    ["action"]
  );
  const result = await pass(state);
  assert.ok(result.valid);
  assert.deepEqual(
    result.engineEvents.filter((e) => e.type === "move-cards"),
    []
  );
  assert.deepEqual(result.state.piles["P1-hand"].cardIds?.length, 2);
  assert.notEqual(result.state.currentPlayer, "P1");
});

test("passing while holding a card that fits stays refused", async () => {
  const state = await setUp({
    "clubs-table": ["7C"],
    "P1-hand": ["6C", "3S"],
    "P2-hand": ["7S"],
    "P3-hand": "rest",
  });
  assert.equal((await pass(state)).valid, false);
});
