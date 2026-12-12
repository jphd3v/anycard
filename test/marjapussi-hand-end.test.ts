import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");
const { english } = await import("../shared/phrase.js");

configureGameData(fsGameData);

const SEATS = ["N", "E", "S", "W"] as const;
type Side = "NS" | "EW";

interface HandEndSetup {
  /** Cards each seat has won in tricks 1-8, as "As", "10h", ... */
  won: Partial<Record<(typeof SEATS)[number], string[]>>;
  /** The one card each seat holds for the last trick, led by N. */
  last: Record<(typeof SEATS)[number], string>;
  gamePoints?: Record<Side, number>;
  marriages?: { suit: string; team: Side; points: number }[];
}

/**
 * Deals a hand, then sets the table as it stands before the ninth trick:
 * the won piles and the last four cards as given, N to lead.
 */
async function playLastTrick(setup: HandEndSetup) {
  let state: GameState = {
    ...loadAndValidateGameConfig("marjapussi", "MARJAPUSSI-HAND-END"),
    gameId: "hand-end",
  };
  const events: GameEvent[] = [];
  const play = async (intent: Record<string, unknown>) => {
    const stepped = await stepIntent(state, events, {
      ...intent,
      gameId: state.gameId,
    } as ClientIntent);
    assert.ok(stepped.valid, `${JSON.stringify(intent)} is accepted`);
    events.push(...stepped.engineEvents);
    state = stepped.state;
  };
  await play({ type: "action", playerId: "N", action: "start-game" });

  const idOf = (code: string) => {
    const rank = code.slice(0, -1);
    const suit = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" }[
      code.slice(-1)
    ];
    const entry = Object.entries(state.cards).find(
      ([, card]) => card.rank === rank && card.suit === suit
    );
    assert.ok(entry, `card ${code}`);
    return Number(entry[0]);
  };
  const piles = structuredClone(state.piles);
  for (const pile of Object.values(piles)) pile.cardIds = [];
  const placed = new Set<number>();
  const put = (pileId: string, codes: string[]) => {
    for (const code of codes) {
      const id = idOf(code);
      assert.ok(!placed.has(id), `${code} placed once`);
      placed.add(id);
      piles[pileId].cardIds.push(id);
    }
  };
  for (const seat of SEATS) {
    put(`${seat}-won`, setup.won[seat] ?? []);
    put(`${seat}-hand`, [setup.last[seat]]);
  }
  assert.equal(placed.size, 36, "every card is placed");
  const rulesState = state.rulesState as Record<string, unknown>;
  state = {
    ...state,
    piles,
    currentPlayer: "N",
    rulesState: {
      ...rulesState,
      trickNumber: 9,
      trickLeader: "N",
      canDeclare: false,
      ...(setup.gamePoints ? { gamePoints: setup.gamePoints } : {}),
      ...(setup.marriages ? { marriages: setup.marriages } : {}),
    },
  };
  for (const seat of SEATS) {
    await play({
      type: "move",
      playerId: seat,
      fromPileId: `${seat}-hand`,
      toPileId: "trick",
      cardId: idOf(setup.last[seat]),
    });
  }
  const after = state.rulesState as {
    gamePoints: Record<Side, number>;
    phase: string;
    result: Parameters<typeof english>[0];
  };
  return {
    gamePoints: after.gamePoints,
    phase: after.phase,
    result: english(after.result),
    winner: state.winner,
    outcome: state.outcome,
  };
}

const ZERO_CARDS = ["7", "8", "9"].flatMap((rank) =>
  ["s", "h", "d", "c"].map((suit) => rank + suit)
);
// N leads the only spade, so N takes the last trick.
const LAST_TRICK_TO_N = { N: "6s", E: "6h", S: "6d", W: "6c" } as const;
const ALL_POINT_CARDS = ["A", "10", "K", "Q", "J"].flatMap((rank) =>
  ["s", "h", "d", "c"].map((suit) => rank + suit)
);
// EW takes one trick of four zero cards; NS everything else.
const EW_ONE_TRICK = {
  E: ZERO_CARDS.slice(0, 4),
  N: [...ALL_POINT_CARDS, ...ZERO_CARDS.slice(4)],
};

test("Marjapussi: the card majority and the last trick are a game point each", async () => {
  const outcome = await playLastTrick({
    won: EW_ONE_TRICK,
    last: LAST_TRICK_TO_N,
    gamePoints: { NS: 3, EW: 4 },
  });
  assert.equal(
    outcome.result,
    "Hand 1: Team NS 2 game points (120 card points), Team EW 0 game points (0 card points)."
  );
  assert.deepEqual(outcome.gamePoints, { NS: 5, EW: 4 });
});

test("Marjapussi: 60 card points each gives no majority point", async () => {
  const ewCards = ["As", "Ah", "Ad", "Ac", "10s", "Ks", "Jh"];
  const nsCards = ALL_POINT_CARDS.filter((code) => !ewCards.includes(code));
  const outcome = await playLastTrick({
    won: {
      E: [...ewCards, ...ZERO_CARDS.slice(0, 1)],
      N: [...nsCards, ...ZERO_CARDS.slice(1)],
    },
    last: LAST_TRICK_TO_N,
  });
  assert.equal(
    outcome.result,
    "Hand 1: Team NS 1 game point (60 card points), Team EW 0 game points (60 card points)."
  );
  assert.deepEqual(outcome.gamePoints, { NS: 1, EW: 0 });
});

test("Marjapussi: declared marriages add their game points at the end of the hand", async () => {
  const outcome = await playLastTrick({
    won: EW_ONE_TRICK,
    last: LAST_TRICK_TO_N,
    marriages: [
      { suit: "spades", team: "NS", points: 2 },
      { suit: "hearts", team: "EW", points: 1 },
    ],
  });
  assert.deepEqual(outcome.gamePoints, { NS: 4, EW: 1 });
});

test("Marjapussi: a side that takes no trick drops to 0 game points", async () => {
  const outcome = await playLastTrick({
    won: { N: [...ALL_POINT_CARDS, ...ZERO_CARDS] },
    last: LAST_TRICK_TO_N,
    gamePoints: { NS: 1, EW: 6 },
  });
  assert.deepEqual(outcome.gamePoints, { NS: 3, EW: 0 });
  assert.equal(outcome.winner, null);
});

test("Marjapussi: going over 10 drops a side to 7", async () => {
  const outcome = await playLastTrick({
    won: EW_ONE_TRICK,
    last: LAST_TRICK_TO_N,
    gamePoints: { NS: 9, EW: 0 },
  });
  assert.deepEqual(outcome.gamePoints, { NS: 7, EW: 0 });
  assert.equal(outcome.winner, null);
  assert.equal(outcome.phase, "setup");
});

test("Marjapussi: exactly 10 game points wins the match", async () => {
  const outcome = await playLastTrick({
    won: EW_ONE_TRICK,
    last: LAST_TRICK_TO_N,
    gamePoints: { NS: 8, EW: 9 },
    marriages: [{ suit: "hearts", team: "EW", points: 2 }],
  });
  // EW goes to 11 and back to 7; NS reaches 10 exactly.
  assert.deepEqual(outcome.gamePoints, { NS: 10, EW: 7 });
  assert.equal(outcome.winner, "Team NS (North & South)");
  assert.equal(outcome.phase, "game-over");
});

test("Marjapussi: both sides reaching exactly 10 on the same deal is a tie", async () => {
  const outcome = await playLastTrick({
    won: EW_ONE_TRICK,
    last: LAST_TRICK_TO_N,
    gamePoints: { NS: 8, EW: 9 },
    marriages: [{ suit: "hearts", team: "EW", points: 1 }],
  });
  assert.deepEqual(outcome.gamePoints, { NS: 10, EW: 10 });
  assert.equal(outcome.winner, null);
  assert.deepEqual(outcome.outcome, { kind: "tie" });
  assert.equal(outcome.phase, "game-over");
});
