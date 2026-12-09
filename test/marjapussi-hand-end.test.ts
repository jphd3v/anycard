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
  inTheBag?: Record<Side, boolean>;
  gamePoints?: Record<Side, number>;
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
      ...(setup.inTheBag ? { inTheBag: setup.inTheBag } : {}),
      ...(setup.gamePoints ? { gamePoints: setup.gamePoints } : {}),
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
    inTheBag: Record<Side, boolean>;
    result: Parameters<typeof english>[0];
  };
  return {
    gamePoints: after.gamePoints,
    inTheBag: after.inTheBag,
    result: english(after.result),
    winner: state.winner,
  };
}

const ZERO_CARDS = ["7", "8", "9"].flatMap((rank) =>
  ["s", "h", "d", "c"].map((suit) => rank + suit)
);
// N leads the only spade, so N takes the last trick and its 10 points.
const LAST_TRICK_TO_N = { N: "6s", E: "6h", S: "6d", W: "6c" } as const;
const ALL_POINT_CARDS = ["A", "10", "K", "Q", "J"].flatMap((rank) =>
  ["s", "h", "d", "c"].map((suit) => rank + suit)
);

test("Marjapussi: equal hand totals give neither side a game point", async () => {
  // EW 65 in cards; NS 55 in cards plus 10 for the last trick.
  const ewCards = ["As", "Ah", "Ad", "Ac", "10s", "Ks", "Qs", "Kh"];
  const nsCards = ALL_POINT_CARDS.filter((code) => !ewCards.includes(code));
  const outcome = await playLastTrick({
    won: {
      E: [...ewCards, ...ZERO_CARDS.slice(0, 8)],
      N: [...nsCards, ...ZERO_CARDS.slice(8)],
    },
    last: LAST_TRICK_TO_N,
  });
  assert.equal(
    outcome.result,
    "Hand 1 result: Team NS 65 points, Team EW 65 points."
  );
  assert.deepEqual(outcome.gamePoints, { NS: 0, EW: 0 });
  assert.deepEqual(outcome.inTheBag, { NS: false, EW: false });
});

test("Marjapussi: a side that takes no trick loses by 2 game points and is in the bag next hand", async () => {
  const outcome = await playLastTrick({
    won: { N: [...ALL_POINT_CARDS, ...ZERO_CARDS] },
    last: LAST_TRICK_TO_N,
  });
  assert.equal(
    outcome.result,
    "Hand 1 result: Team NS 130 points, Team EW 0 points."
  );
  assert.deepEqual(outcome.gamePoints, { NS: 2, EW: 0 });
  assert.deepEqual(outcome.inTheBag, { NS: false, EW: true });
});

test("Marjapussi: a side in the bag scores no game point, and leaves the bag by taking a trick", async () => {
  const outcome = await playLastTrick({
    won: { N: [...ALL_POINT_CARDS, ...ZERO_CARDS] },
    last: LAST_TRICK_TO_N,
    inTheBag: { NS: true, EW: false },
  });
  // NS has the higher total but is in the bag: neither side scores.
  assert.deepEqual(outcome.gamePoints, { NS: 0, EW: 0 });
  assert.deepEqual(outcome.inTheBag, { NS: false, EW: true });
});

test("Marjapussi: the side in the bag cannot stop its opponents scoring", async () => {
  const outcome = await playLastTrick({
    won: { N: [...ALL_POINT_CARDS, ...ZERO_CARDS] },
    last: LAST_TRICK_TO_N,
    inTheBag: { NS: false, EW: true },
  });
  assert.deepEqual(outcome.gamePoints, { NS: 2, EW: 0 });
  assert.deepEqual(outcome.inTheBag, { NS: false, EW: true });
});

test("Marjapussi: one game point when the loser has 20 or more", async () => {
  // EW takes exactly 20 in cards: 10h and 10d.
  const ewCards = ["10h", "10d"];
  const outcome = await playLastTrick({
    won: {
      E: [...ewCards, ...ZERO_CARDS.slice(0, 2)],
      N: [
        ...ALL_POINT_CARDS.filter((code) => !ewCards.includes(code)),
        ...ZERO_CARDS.slice(2),
      ],
    },
    last: LAST_TRICK_TO_N,
  });
  assert.equal(
    outcome.result,
    "Hand 1 result: Team NS 110 points, Team EW 20 points."
  );
  assert.deepEqual(outcome.gamePoints, { NS: 1, EW: 0 });
});

test("Marjapussi: the side reaching 12 game points wins the match", async () => {
  const outcome = await playLastTrick({
    won: { N: [...ALL_POINT_CARDS, ...ZERO_CARDS] },
    last: LAST_TRICK_TO_N,
    gamePoints: { NS: 10, EW: 11 },
  });
  assert.deepEqual(outcome.gamePoints, { NS: 12, EW: 11 });
  assert.equal(outcome.winner, "Team NS (North & South)");
});
