import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { createRandom, fisherYates, stringToSeed } =
  await import("../backend/src/util/random.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

type Step = Awaited<ReturnType<typeof stepIntent>>;
type PileId = "P1-hand" | "P2-hand" | "P1-won" | "P2-won" | "table" | "deck";

/** Card id by short name: "7D" is the Seven of diamonds (coins). */
function cardId(state: GameState, name: string): number {
  const suits: Record<string, string> = {
    C: "clubs",
    D: "diamonds",
    H: "hearts",
    S: "spades",
  };
  const rank = name.slice(0, -1);
  const suit = suits[name.slice(-1)];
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

/**
 * Exactly one pile is "rest": the cards not named elsewhere, as every card
 * lies in some pile. Piles left out are empty.
 */
async function setUp(
  piles: Partial<Record<PileId, string[] | "rest">>,
  rulesState: Record<string, unknown> = {}
): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("scopa", "SCOPA-PLAY-1"),
    gameId: "scopa-play",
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
  Object.assign(state.rulesState as object, rulesState);
  state.currentPlayer = "P1";
  return state;
}

const play = (state: GameState, name: string, to: "capture" | "table") =>
  stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId: state.currentPlayer!,
    fromPileId: `${state.currentPlayer}-hand`,
    toPileId: to,
    cardId: cardId(state, name),
  });

function accepted(result: Step): Extract<Step, { valid: true }> {
  assert.ok(
    result.valid,
    result.valid ? "" : `refused: ${english(result.reason)}`
  );
  return result;
}

function refused(result: Step, reason: RegExp) {
  assert.equal(result.valid, false, "the move is refused");
  if (!result.valid) assert.match(english(result.reason), reason);
}

const rules = (state: GameState) =>
  state.rulesState as {
    hasDealt: boolean;
    dealNumber: number;
    phase: string;
    lastCapturer: string | null;
    scopas: Record<string, number>;
    result: Parameters<typeof english>[0] | null;
  };

/** The scoreboard row whose label starts with `label`, as [P1, P2]. */
function scoreRow(state: GameState, label: string): string[] {
  const cells = state.scoreboards[0].cells;
  const head = cells.find(
    (cell) => cell.col === 0 && english(cell.text).startsWith(label)
  );
  assert.ok(head, label);
  return [1, 2].map((col) =>
    english(cells.find((c) => c.row === head.row && c.col === col)!.text)
  );
}

test("scopa: a rank match is taken before any sum", async () => {
  const state = await setUp({
    "P1-hand": ["7D", "AC"],
    "P2-hand": ["2H"],
    table: ["3C", "4C", "7H", "KS"],
    deck: "rest",
  });
  const after = accepted(await play(state, "7D", "capture")).state;
  assert.deepEqual(names(after, after.piles["P1-won"].cardIds), ["7D", "7H"]);
  assert.deepEqual(names(after, after.piles.table.cardIds), ["3C", "4C", "KS"]);
  assert.equal(after.currentPlayer, "P2");
  assert.equal(rules(after).lastCapturer, "P1");
});

test("scopa: of several equal ranks the first on the table is taken", async () => {
  const state = await setUp({
    "P1-hand": ["7D", "AC"],
    "P2-hand": ["2H"],
    table: ["7H", "7C", "KS"],
    deck: "rest",
  });
  const after = accepted(await play(state, "7D", "capture")).state;
  assert.deepEqual(names(after, after.piles["P1-won"].cardIds), ["7D", "7H"]);
});

test("scopa: a sum capture takes the combination with the most cards", async () => {
  const state = await setUp({
    "P1-hand": ["7H", "AH"],
    "P2-hand": ["2H"],
    table: ["AC", "2C", "4C", "3S", "KS"],
    deck: "rest",
  });
  const after = accepted(await play(state, "7H", "capture")).state;
  assert.deepEqual(names(after, after.piles["P1-won"].cardIds), [
    "7H",
    "AC",
    "2C",
    "4C",
  ]);
  assert.deepEqual(names(after, after.piles.table.cardIds), ["3S", "KS"]);
});

test("scopa: a Jack counts 8 and takes a 5 and a 3", async () => {
  const state = await setUp({
    "P1-hand": ["JH", "AH"],
    "P2-hand": ["2H"],
    table: ["5C", "3S", "KH"],
    deck: "rest",
  });
  const after = accepted(await play(state, "JH", "capture")).state;
  assert.deepEqual(names(after, after.piles["P1-won"].cardIds), [
    "JH",
    "5C",
    "3S",
  ]);
});

test("scopa: a card that takes nothing may only trail", async () => {
  const state = await setUp({
    "P1-hand": ["AH", "2H"],
    "P2-hand": ["3H"],
    table: ["KS", "QS"],
    deck: "rest",
  });
  refused(await play(state, "AH", "capture"), /takes nothing on the table/);
  const after = accepted(await play(state, "AH", "table")).state;
  assert.deepEqual(names(after, after.piles.table.cardIds), ["KS", "QS", "AH"]);
  assert.equal(after.currentPlayer, "P2");
  assert.equal(rules(after).lastCapturer, null);
});

test("scopa: clearing the table during the hand scores a Scopa", async () => {
  const state = await setUp({
    "P1-hand": ["5C", "2D"],
    "P2-hand": ["3H"],
    table: ["2C", "3C"],
    deck: "rest",
  });
  const result = accepted(await play(state, "5C", "capture"));
  const after = result.state;
  assert.equal(after.piles.table.cardIds.length, 0);
  assert.deepEqual(rules(after).scopas, { P1: 1, P2: 0 });
  assert.deepEqual(scoreRow(after, "Scopas"), ["1", "0"]);
  assert.ok(
    result.engineEvents.some(
      (event) =>
        event.type === "announce" && english(event.text).startsWith("Scopa by")
    )
  );
  assert.equal(after.currentPlayer, "P2");
});

test("scopa: when both hands are empty three more cards each are dealt, none to the table", async () => {
  const state = await setUp({
    "P1-hand": ["AH"],
    table: ["KS"],
    deck: "rest",
  });
  const deckBefore = state.piles.deck.cardIds.length;
  const after = accepted(await play(state, "AH", "table")).state;
  assert.equal(after.piles["P1-hand"].cardIds.length, 3);
  assert.equal(after.piles["P2-hand"].cardIds.length, 3);
  assert.equal(after.piles.deck.cardIds.length, deckBefore - 6);
  assert.deepEqual(names(after, after.piles.table.cardIds), ["KS", "AH"]);
  assert.equal(after.currentPlayer, "P2");
  assert.equal(after.winner, null);
});

/**
 * P1: settebello and the best primiera (three Sevens and a Six, 81).
 * P2: most cards and most coins, one Scopa, primiera 75.
 */
const scoredHand = {
  "P1-hand": ["AH"],
  table: ["KH"],
  "P1-won": ["7D", "7C", "7H", "6S"],
  "P2-won": "rest" as const,
};

test("scopa: the hand ends with the table to the last capturer and each category scored", async () => {
  const state = await setUp(scoredHand, {
    lastCapturer: "P2",
    scopas: { P1: 0, P2: 1 },
  });
  const result = accepted(await play(state, "AH", "table"));
  const toLast = result.engineEvents.find(
    (event) =>
      event.type === "move-cards" &&
      event.fromPileId === "table" &&
      event.toPileId === "P2-won"
  );
  assert.ok(toLast && toLast.type === "move-cards");
  assert.deepEqual(names(state, toLast.cardIds), ["KH", "AH"]);

  const after = result.state;
  assert.deepEqual(scoreRow(after, "Cards"), ["4", "36"]);
  assert.deepEqual(scoreRow(after, "Coins"), ["1", "9"]);
  assert.deepEqual(scoreRow(after, "Settebello"), ["✓", ""]);
  assert.deepEqual(scoreRow(after, "Primiera"), ["81", "75"]);
  assert.deepEqual(scoreRow(after, "Scopas"), ["0", "1"]);
  assert.deepEqual(scoreRow(after, "Total"), ["2", "3"]);
  assert.equal(after.winner, "P2");
  assert.equal(
    english(rules(after).result!),
    "Hand 1 result: P1 2 points, P2 3 points."
  );
  assert.equal(rules(after).phase, "ended");
  assert.deepEqual(legalIntentsForPlayer(after, [], "P1"), []);
});

test("scopa: a suit with no captured card counts 0 in the primiera", async () => {
  const state = await setUp(
    {
      "P1-hand": ["AH"],
      table: ["KH"],
      "P1-won": ["7D", "7C", "7H"],
      "P2-won": "rest",
    },
    { lastCapturer: "P2" }
  );
  const after = accepted(await play(state, "AH", "table")).state;
  assert.deepEqual(scoreRow(after, "Primiera"), ["63", "75"]);
});

test("scopa: no Scopa for clearing the table with the hand's last card", async () => {
  const state = await setUp({
    "P1-hand": ["5C"],
    table: ["2C", "3C"],
    "P2-won": "rest",
  });
  const after = accepted(await play(state, "5C", "capture")).state;
  assert.deepEqual(rules(after).scopas, { P1: 0, P2: 0 });
  assert.deepEqual(scoreRow(after, "Scopas"), ["0", "0"]);
  assert.equal(rules(after).phase, "ended");
});

/**
 * rules.md calls a tied hand a draw; the code leaves the game without a
 * winner and lets Start game replay a fresh hand with the scopas reset.
 */
test("scopa: a tied hand has no winner and Start game replays it", async () => {
  const state = await setUp(scoredHand, {
    lastCapturer: "P2",
    scopas: { P1: 1, P2: 1 },
  });
  const after = accepted(await play(state, "AH", "table")).state;
  assert.deepEqual(scoreRow(after, "Total"), ["3", "3"]);
  assert.equal(after.winner, null);
  assert.equal(rules(after).phase, "ended");
  assert.equal(rules(after).hasDealt, false);
  assert.deepEqual(
    legalIntentsForPlayer(after, [], "P1").map((intent) =>
      intent.type === "action" ? intent.action : intent.type
    ),
    ["start-game"]
  );
  const replay = accepted(
    await stepIntent(after, [], {
      type: "action",
      gameId: after.gameId,
      playerId: "P1",
      action: "start-game",
    })
  ).state;
  assert.equal(rules(replay).dealNumber, 2);
  assert.deepEqual(rules(replay).scopas, { P1: 0, P2: 0 });
  assert.equal(replay.piles.table.cardIds.length, 4);
  assert.equal(replay.currentPlayer, "P1");
});

test("scopa: a first table with three or more Kings is dealt again", async () => {
  const kings = new Set([10, 20, 30, 40]);
  let seed = "";
  for (let i = 0; i < 5000 && !seed; i++) {
    const candidate = `KINGS-${i}`;
    const random = createRandom(stringToSeed(candidate) + 1);
    const order = fisherYates(
      Array.from({ length: 40 }, (_, n) => n + 1),
      random
    );
    const tableKings = order.slice(6, 10).filter((id) => kings.has(id));
    if (tableKings.length >= 3) seed = candidate;
  }
  assert.ok(seed, "a seed whose first shuffle puts 3+ Kings on the table");

  const fresh: GameState = {
    ...loadAndValidateGameConfig("scopa", seed),
    gameId: "kings",
  };
  for (const id of kings) assert.equal(fresh.cards[id].rank, "K");
  const started = accepted(
    await stepIntent(fresh, [], {
      type: "action",
      gameId: fresh.gameId,
      playerId: "P1",
      action: "start-game",
    })
  ).state;
  const table = started.piles.table.cardIds;
  assert.equal(table.length, 4);
  assert.ok(table.filter((id) => kings.has(id)).length < 3);
});
