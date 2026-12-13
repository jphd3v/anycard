import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");
const { kasinoPlugin } = await import("../backend/src/rules/impl/kasino.js");

configureGameData(fsGameData);

type Step = Awaited<ReturnType<typeof stepIntent>>;
type PileId = "P1-hand" | "P2-hand" | "P1-won" | "P2-won" | "table" | "deck";

/** Card id by short name: "10D" is the Ten of diamonds (Big Kasino). */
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

const suitRange = (suit: string, ranks: string[]) =>
  ranks.map((rank) => `${rank}${suit}`);

/**
 * Exactly one pile is "rest": the cards not named elsewhere, as every card
 * lies in some pile. Piles left out are empty. P1 is to move.
 */
async function setUp(
  piles: Partial<Record<PileId, string[] | "rest">>,
  rulesState: Record<string, unknown> = {}
): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("kasino", "KASINO-PLAY-1"),
    gameId: "kasino-play",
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
    sweeps: Record<string, number>;
    scores: Record<string, number>;
    handPoints: Record<string, number>;
  };

const won = (state: GameState, playerId: string) =>
  names(state, state.piles[`${playerId}-won`].cardIds);

const midHand = {
  "P2-hand": ["4H", "5H"],
  deck: "rest" as const,
};

test("kasino: an Ace from hand counts 14, so it can't take a single Ace", async () => {
  const state = await setUp({
    ...midHand,
    "P1-hand": ["AC", "3C"],
    table: ["AH", "5S"],
  });
  refused(await play(state, "AC", "capture"), /takes nothing on the table/);
});

test("kasino: an Ace from hand takes cards worth 14 on the table, a table Ace counting 1", async () => {
  const state = await setUp({
    ...midHand,
    "P1-hand": ["AC", "3C"],
    table: ["AH", "KS", "9D"],
  });
  const after = accepted(await play(state, "AC", "capture")).state;
  assert.deepEqual(won(after, "P1"), ["AC", "AH", "KS"]);
  assert.deepEqual(names(after, after.piles.table.cardIds), ["9D"]);
  assert.equal(rules(after).handPoints.P1, 2);
});

/** P1 moves table cards to the capture place, one at a time. */
async function pickAll(state: GameState, cards: string[]): Promise<GameState> {
  for (const name of cards) {
    state = accepted(
      await stepIntent(state, [], {
        type: "move",
        gameId: state.gameId,
        playerId: "P1",
        fromPileId: "table",
        toPileId: "capture",
        cardId: cardId(state, name),
      })
    ).state;
  }
  return state;
}

test("kasino: one card takes every disjoint rank match and sum at once", async () => {
  const state = await setUp({
    ...midHand,
    "P1-hand": ["10H", "3C"],
    table: ["7C", "3D", "6H", "4S", "10S", "9C"],
  });
  const played = accepted(await play(state, "10H", "capture")).state;
  // Nothing else on the table can join the last pick, so it completes the
  // capture.
  const after = await pickAll(played, ["10S", "7C", "3D", "6H", "4S"]);
  assert.deepEqual(won(after, "P1").sort(), [
    "10H",
    "10S",
    "3D",
    "4S",
    "6H",
    "7C",
  ]);
  assert.deepEqual(names(after, after.piles.table.cardIds), ["9C"]);
  assert.equal(after.currentPlayer, "P2");
});

test("kasino: the 2 of spades counts 15 from hand and scores 1 point", async () => {
  const state = await setUp({
    ...midHand,
    "P1-hand": ["2S", "3C"],
    table: ["9C", "6H", "KS"],
  });
  const after = accepted(await play(state, "2S", "capture")).state;
  assert.deepEqual(won(after, "P1"), ["2S", "9C", "6H"]);
  assert.equal(rules(after).handPoints.P1, 1);
});

test("kasino: the 10 of diamonds counts 10 on the table and scores 2 points when taken", async () => {
  const state = await setUp({
    ...midHand,
    "P1-hand": ["10C", "3C"],
    table: ["10D", "KS"],
  });
  const after = accepted(await play(state, "10C", "capture")).state;
  assert.deepEqual(won(after, "P1"), ["10C", "10D"]);
  assert.equal(rules(after).handPoints.P1, 2);
});

test("kasino: a card that could capture may still trail", async () => {
  const state = await setUp({
    ...midHand,
    "P1-hand": ["KC", "3C"],
    table: ["KS", "9D"],
  });
  const after = accepted(await play(state, "KC", "table")).state;
  assert.deepEqual(names(after, after.piles.table.cardIds), ["KS", "9D", "KC"]);
  assert.equal(rules(after).lastCapturer, null);
  assert.equal(after.currentPlayer, "P2");
});

/**
 * Two captures of three cards each: A♥ 3♥ J♥ (1 point) or 10♦ 3♥ 2♥
 * (2 points). A bot breaks the tie by weighing an Ace above the Big Kasino
 * and takes the Ace.
 */
test("kasino: between equal-size captures a bot takes the one with the Ace over the 10 of diamonds", async () => {
  const state = await setUp({
    ...midHand,
    "P1-hand": ["2S", "3C"],
    table: ["AH", "3H", "JH", "10D", "2H"],
  });
  let after = accepted(await play(state, "2S", "capture")).state;
  while ((after.rulesState as { pending?: unknown }).pending) {
    const choice = kasinoPlugin.ruleModule.botIntent!(
      after,
      "P1",
      legalIntentsForPlayer(after, [], "P1")
    );
    assert.ok(choice, "the bot picks");
    after = accepted(await stepIntent(after, [], choice)).state;
  }
  assert.deepEqual(won(after, "P1"), ["2S", "AH", "3H", "JH"]);
  assert.deepEqual(names(after, after.piles.table.cardIds), ["10D", "2H"]);
  assert.equal(rules(after).handPoints.P1, 2);
});

test("kasino: no mökki in the last deal of a hand", async () => {
  const state = await setUp(
    {
      "P1-hand": ["5C", "9H"],
      "P2-hand": ["KD"],
      table: ["2C", "3C"],
      "P2-won": "rest",
    },
    { isLastDeal: true }
  );
  const result = accepted(await play(state, "5C", "capture"));
  assert.equal(result.state.piles.table.cardIds.length, 0);
  assert.deepEqual(rules(result.state).sweeps, { P1: 0, P2: 0 });
  assert.ok(!result.engineEvents.some((event) => event.type === "announce"));
});

/**
 * The hand's last card: P1 trails A♣, and the table (K♥, A♣) goes to P2, the
 * last capturer, with the Ace's point. P1 has the most cards (27 to 25),
 * P2 the most spades (7 to 6).
 */
const lastCard = {
  "P1-hand": ["AC"],
  table: ["KH"],
  "P1-won": [
    ...suitRange("S", ["A", "2", "3", "4", "5", "6"]),
    ...suitRange("C", ["2", "3", "4", "5", "6", "7", "8", "9", "10"]),
    ...suitRange("C", ["J", "Q", "K"]),
    ...suitRange("D", ["A", "2", "3", "4", "5", "6", "7", "8", "9"]),
  ],
  "P2-won": "rest" as const,
};

const lastDeal = (scores: Record<string, number>) => ({
  isLastDeal: true,
  lastCapturer: "P2",
  scores,
  sweeps: { P1: 0, P2: 0 },
  handPoints: { P1: 0, P2: 0 },
});

test("kasino: at the hand's end the table goes to the last capturer and the majorities score", async () => {
  const state = await setUp(lastCard, lastDeal({ P1: 0, P2: 0 }));
  const result = accepted(await play(state, "AC", "table"));
  const toLast = result.engineEvents.find(
    (event) =>
      event.type === "move-cards" &&
      event.fromPileId === "table" &&
      event.toPileId === "P2-won"
  );
  assert.ok(toLast && toLast.type === "move-cards");
  assert.deepEqual(names(state, toLast.cardIds), ["KH", "AC"]);
  const after = result.state;
  // P1: most cards 1. P2: the Ace 1, most spades 2.
  assert.deepEqual(rules(after).scores, { P1: 1, P2: 3 });
  assert.equal(after.winner, null);
  assert.equal(rules(after).phase, "dealing");
  assert.equal(rules(after).dealNumber, 2);
});

test("kasino: when both players made a mökki in the hand each loses one", async () => {
  const state = await setUp(lastCard, {
    ...lastDeal({ P1: 0, P2: 0 }),
    sweeps: { P1: 2, P2: 1 },
  });
  const after = accepted(await play(state, "AC", "table")).state;
  assert.deepEqual(rules(after).scores, { P1: 2, P2: 3 });
});

test("kasino: a mökki only one player made scores at the hand's end", async () => {
  const state = await setUp(lastCard, {
    ...lastDeal({ P1: 0, P2: 0 }),
    sweeps: { P1: 2, P2: 0 },
  });
  const after = accepted(await play(state, "AC", "table")).state;
  assert.deepEqual(rules(after).scores, { P1: 3, P2: 3 });
});

test("kasino: when both reach 16 at once the higher score wins", async () => {
  const state = await setUp(lastCard, lastDeal({ P1: 15, P2: 14 }));
  const after = accepted(await play(state, "AC", "table")).state;
  // 15 + 1 against 14 + 3; the winning hand's points are not folded into
  // `scores`, as the game ends before the hand is closed.
  assert.equal(after.winner, "P2");
  assert.equal(after.currentPlayer, null);
  assert.equal(rules(after).phase, "ended");
  assert.deepEqual(legalIntentsForPlayer(after, [], "P1"), []);
});

test("kasino: level scores at 16 or more go to the one with more Ace and Kasino points in the hand", async () => {
  const state = await setUp(lastCard, lastDeal({ P1: 15, P2: 13 }));
  const after = accepted(await play(state, "AC", "table")).state;
  // 15 + 1 (cards) against 13 + 1 (the Ace) + 2 (spades): level at 16, and
  // only P2 took an Ace.
  assert.equal(after.winner, "P2");
  assert.equal(rules(after).phase, "ended");
});

test("kasino: level scores and level Ace and Kasino points go to the one with more spades", async () => {
  const state = await setUp(lastCard, {
    ...lastDeal({ P1: 15, P2: 14 }),
    handPoints: { P1: 1, P2: 0 },
  });
  const after = accepted(await play(state, "AC", "table")).state;
  // 15 + 1 + 1 (cards) against 14 + 1 (the Ace) + 2 (spades): level at 17,
  // a point each from Aces and Kasinos, and P2 has 7 spades to 6. With 13
  // spades between two players the spades never tie.
  assert.equal(after.winner, "P2");
});

test("kasino: no mökki once a player's points in the hand reach 10", async () => {
  const state = await setUp(
    { ...midHand, "P1-hand": ["5C", "9H"], table: ["2C", "3C"] },
    { scores: { P1: 0, P2: 8 }, handPoints: { P1: 0, P2: 2 } }
  );
  const result = accepted(await play(state, "5C", "capture"));
  assert.equal(result.state.piles.table.cardIds.length, 0);
  assert.equal(rules(result.state).sweeps.P1 ?? 0, 0);
  const below = await setUp(
    { ...midHand, "P1-hand": ["5C", "9H"], table: ["2C", "3C"] },
    { scores: { P1: 0, P2: 8 }, handPoints: { P1: 0, P2: 1 } }
  );
  const swept = accepted(await play(below, "5C", "capture"));
  assert.equal(rules(swept.state).sweeps.P1, 1);
});

test("kasino: reaching 16 with a capture ends the game at once, mid-hand", async () => {
  const state = await setUp(
    {
      ...midHand,
      "P1-hand": ["KC", "3C"],
      table: ["AH", "KS"],
    },
    { scores: { P1: 15, P2: 12 }, handPoints: { P1: 0, P2: 0 } }
  );
  // The King takes the King; the table Ace is left: no point yet.
  const kingOnly = accepted(await play(state, "KC", "capture")).state;
  assert.equal(kingOnly.winner, null);
  const withAce = await setUp(
    {
      ...midHand,
      "P1-hand": ["KC", "3C"],
      table: ["AH", "QS"],
    },
    { scores: { P1: 15, P2: 12 }, handPoints: { P1: 0, P2: 0 } }
  );
  const after = accepted(await play(withAce, "KC", "capture")).state;
  assert.deepEqual(won(after, "P1"), ["KC", "AH", "QS"]);
  assert.equal(after.winner, "P1");
  assert.equal(after.currentPlayer, null);
  assert.deepEqual(legalIntentsForPlayer(after, [], "P2"), []);
});
