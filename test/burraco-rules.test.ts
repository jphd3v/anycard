import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

interface Position {
  /** Cards by label ("5♦", "Joker"), in pile order. */
  hand: string[];
  melds?: string[][];
  opponentHand?: string[];
  opponentMelds?: string[][];
  /** Deck cards, top last; the rest of the pack goes to the discard pile. */
  deck?: string[];
  deckSize?: number;
  pozzettoTaken?: boolean;
  turnPhase?: "must-draw" | "meld-or-discard";
  totalScores?: Record<string, number>;
}

interface Built {
  state: GameState;
  seat: string;
  other: string;
  /** Card ids per label as placed, in the order of `labels`. */
  ids: (labels: string[]) => number[];
}

interface RulesState {
  turnPhase: string;
  hasDealt: boolean;
  phase: string;
  dealNumber: number;
  hasTakenPozzetto: Record<string, boolean>;
  pendingPozzettoPickup: Record<string, boolean>;
  pozzettoPileByPlayer: Record<string, string | null>;
  totalScores: Record<string, number>;
  lastHandScores: Record<string, number>;
  terminalAfterDiscard: boolean;
}

const rules = (state: GameState) => state.rulesState as RulesState;

/** The first seat to move, at a hand laid out as `position` describes. */
async function build(position: Position): Promise<Built> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("burraco", "BURRACO-RULES-1"),
    gameId: "burraco-rules",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: fresh.players[0].id,
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);
  const seat = state.currentPlayer!;
  const other = state.players.map((p) => p.id).find((id) => id !== seat)!;

  const free = new Map<string, number[]>();
  for (const card of Object.values(state.cards)) {
    const label = card.rank === "JOKER" ? "Joker" : card.label!;
    free.set(label, [...(free.get(label) ?? []), card.id]);
  }
  const placedByLabel = new Map<string, number[]>();
  const take = (labels: string[]) =>
    labels.map((label) => {
      const id = free.get(label)?.shift();
      assert.ok(id !== undefined, `a free ${label}`);
      placedByLabel.set(label, [...(placedByLabel.get(label) ?? []), id]);
      return id;
    });

  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  state.piles[`${seat}-hand`].cardIds = take(position.hand);
  state.piles[`${other}-hand`].cardIds = take(
    position.opponentHand ?? ["3♣", "4♣", "9♥"]
  );
  (position.melds ?? []).forEach((meld, i) => {
    state.piles[`${seat}-meld-${i + 1}`].cardIds = take(meld);
  });
  (position.opponentMelds ?? []).forEach((meld, i) => {
    state.piles[`${other}-meld-${i + 1}`].cardIds = take(meld);
  });
  const deckTop = take(position.deck ?? []);
  const rest = [...free.values()].flat();
  const pozzetti = position.pozzettoTaken ? 1 : 2;
  state.piles["pozzetto-1"].cardIds = rest.splice(0, 11);
  if (pozzetti === 2) state.piles["pozzetto-2"].cardIds = rest.splice(0, 11);
  const deckSize = position.deckSize ?? 20;
  state.piles.deck.cardIds = [
    ...rest.splice(0, Math.max(0, deckSize - deckTop.length)),
    ...deckTop,
  ];
  state.piles.discard.cardIds = rest;

  const rulesState = rules(state);
  rulesState.turnPhase = position.turnPhase ?? "meld-or-discard";
  rulesState.hasTakenPozzetto = {
    ...rulesState.hasTakenPozzetto,
    [seat]: position.pozzettoTaken ?? false,
  };
  if (position.pozzettoTaken) {
    rulesState.pozzettoPileByPlayer = {
      ...rulesState.pozzettoPileByPlayer,
      [seat]: "pozzetto-2",
    };
  }
  if (position.totalScores) rulesState.totalScores = position.totalScores;

  const placed = (labels: string[]) => {
    const seen = new Map<string, number>();
    return labels.map((label) => {
      const n = seen.get(label) ?? 0;
      seen.set(label, n + 1);
      return placedByLabel.get(label)![n];
    });
  };
  return { state, seat, other, ids: placed };
}

function move(
  state: GameState,
  playerId: string,
  fromPileId: string,
  toPileId: string,
  cardIds: number[]
) {
  const intent: ClientIntent = {
    type: "move",
    gameId: state.gameId,
    playerId,
    fromPileId,
    toPileId,
    ...(cardIds.length === 1 ? { cardId: cardIds[0] } : { cardIds }),
  } as ClientIntent;
  return stepIntent(state, [], intent);
}

const labelsOf = (state: GameState, pileId: string) =>
  state.piles[pileId].cardIds.map((id) =>
    state.cards[id].rank === "JOKER" ? "Joker" : state.cards[id].label
  );

async function addToMeld(meld: string[], card: string) {
  const { state, seat } = await build({
    hand: [card, "9♥", "10♥"],
    melds: [meld],
  });
  const [cardId] = state.piles[`${seat}-hand`].cardIds;
  const result = await move(state, seat, `${seat}-hand`, `${seat}-meld-1`, [
    cardId,
  ]);
  return { result, seat };
}

test("a Burraco wild at the top of a run keeps its card when the run grows past it", async () => {
  const { result, seat } = await addToMeld(["5♦", "6♦", "2♣"], "8♦");
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(labelsOf(result.state, `${seat}-meld-1`), [
    "5♦",
    "6♦",
    "2♣",
    "8♦",
  ]);
});

test("a Burraco joker at the top of a run keeps its card when the run grows past it", async () => {
  const { result, seat } = await addToMeld(["5♦", "6♦", "Joker"], "8♦");
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(labelsOf(result.state, `${seat}-meld-1`), [
    "5♦",
    "6♦",
    "Joker",
    "8♦",
  ]);
});

test("a Burraco wild standing for a 7 can't be moved to stand for a 4", async () => {
  const { result } = await addToMeld(["5♦", "6♦", "2♣"], "3♦");
  assert.equal(result.valid, false);
  assert.match(
    english(result.reason),
    /can only be replaced by the card it stands for/
  );
});

test("a Burraco joker in the middle of a run is replaced by the card it stands for", async () => {
  const { result, seat } = await addToMeld(["3♦", "Joker", "5♦"], "4♦");
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(labelsOf(result.state, `${seat}-meld-1`), [
    "3♦",
    "4♦",
    "5♦",
    "Joker",
  ]);
});

test("a Burraco 2 in the middle of a run is replaced by the card it stands for", async () => {
  const { result, seat } = await addToMeld(["3♦", "2♣", "5♦"], "4♦");
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(labelsOf(result.state, `${seat}-meld-1`), [
    "3♦",
    "4♦",
    "5♦",
    "2♣",
  ]);
});

test("a Burraco wild in the middle of a run can't be replaced by another card", async () => {
  const { result } = await addToMeld(["3♦", "Joker", "6♦"], "4♦");
  assert.equal(result.valid, false);
});

const fullRun = [
  "A♥",
  "2♥",
  "3♥",
  "4♥",
  "5♥",
  "6♥",
  "7♥",
  "8♥",
  "9♥",
  "10♥",
  "J♥",
  "Q♥",
  "K♥",
];

test("a Burraco 13-card natural run takes one wild as a 14th card, and no more", async () => {
  const first = await build({ hand: ["2♣", "Joker", "9♠"], melds: [fullRun] });
  const [two, joker] = first.state.piles[`${first.seat}-hand`].cardIds;
  const added = await move(
    first.state,
    first.seat,
    `${first.seat}-hand`,
    `${first.seat}-meld-1`,
    [two]
  );
  assert.ok(added.valid, JSON.stringify(added));
  assert.equal(added.state.piles[`${first.seat}-meld-1`].cardIds.length, 14);

  const second = await move(
    added.state,
    first.seat,
    `${first.seat}-hand`,
    `${first.seat}-meld-1`,
    [joker]
  );
  assert.equal(second.valid, false);
});

test("a Burraco seat may not start a second set of a rank it already has on the table", async () => {
  const { state, seat, ids } = await build({
    hand: ["9♣", "9♦", "9♥", "4♠", "5♠"],
    melds: [["9♠", "9♣", "9♦"]],
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    `${seat}-meld-2`,
    ids(["9♣", "9♦", "9♥"]).slice(0, 3)
  );
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /already have a set of 9s/);
});

/** The ids of the cards a meld pile's burraco marker turns sideways. */
function sideways(state: GameState, pileId: string): number[] {
  return state.piles[pileId].cardIds.filter(
    (id) => state.cardVisuals?.[id]?.rotationDeg === 90
  );
}

test("a Burraco clean burraco shows two sideways cards and a dirty one shows one", async () => {
  const { state, seat } = await build({
    hand: ["8♠", "10♦", "4♠", "5♠"],
    melds: [
      ["2♠", "3♠", "4♠", "5♠", "6♠", "7♠"],
      ["4♦", "5♦", "6♦", "7♦", "Joker", "9♦"],
    ],
  });
  const [eight, ten] = state.piles[`${seat}-hand`].cardIds;
  const clean = await move(state, seat, `${seat}-hand`, `${seat}-meld-1`, [
    eight,
  ]);
  assert.ok(clean.valid, JSON.stringify(clean));
  assert.equal(sideways(clean.state, `${seat}-meld-1`).length, 2);
  assert.equal(sideways(clean.state, `${seat}-meld-2`).length, 0);

  const dirty = await move(
    clean.state,
    seat,
    `${seat}-hand`,
    `${seat}-meld-2`,
    [ten]
  );
  assert.ok(dirty.valid, JSON.stringify(dirty));
  assert.equal(sideways(dirty.state, `${seat}-meld-2`).length, 1);
  assert.equal(sideways(dirty.state, `${seat}-meld-1`).length, 2);
});

test("a Burraco seat that melds its whole hand takes the pozzetto at once and plays on", async () => {
  const { state, seat } = await build({ hand: ["9♣", "9♦", "9♥"] });
  const pozzetto = [...state.piles["pozzetto-1"].cardIds];
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    `${seat}-meld-1`,
    state.piles[`${seat}-hand`].cardIds
  );
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(
    [...result.state.piles[`${seat}-hand`].cardIds].sort(),
    [...pozzetto].sort()
  );
  assert.equal(result.state.piles["pozzetto-1"].cardIds.length, 0);
  assert.equal(result.state.currentPlayer, seat);
  assert.equal(rules(result.state).turnPhase, "meld-or-discard");
  assert.equal(rules(result.state).hasTakenPozzetto[seat], true);
});

test("a Burraco seat that discards its last card gets the pozzetto at its next turn", async () => {
  const { state, seat, other } = await build({ hand: ["9♣"] });
  const pozzetto = [...state.piles["pozzetto-1"].cardIds];
  const discarded = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.ok(discarded.valid, JSON.stringify(discarded));
  assert.equal(discarded.state.currentPlayer, other);
  assert.equal(discarded.state.piles[`${seat}-hand`].cardIds.length, 0);
  assert.equal(discarded.state.piles["pozzetto-1"].cardIds.length, 11);
  assert.equal(rules(discarded.state).pendingPozzettoPickup[seat], true);

  const top = discarded.state.piles.deck.cardIds.at(-1)!;
  const drawn = await move(discarded.state, other, "deck", `${other}-hand`, [
    top,
  ]);
  assert.ok(drawn.valid, JSON.stringify(drawn));
  const theirs = drawn.state.piles[`${other}-hand`].cardIds[0];
  const passed = await move(drawn.state, other, `${other}-hand`, "discard", [
    theirs,
  ]);
  assert.ok(passed.valid, JSON.stringify(passed));
  assert.equal(passed.state.currentPlayer, seat);
  assert.deepEqual(
    [...passed.state.piles[`${seat}-hand`].cardIds].sort(),
    [...pozzetto].sort()
  );
  assert.equal(rules(passed.state).pendingPozzettoPickup[seat], false);
});

const burraco = ["3♠", "4♠", "5♠", "6♠", "7♠", "8♠", "9♠"];

test("a Burraco seat closes with a burraco and its pozzetto taken, and the hand is scored", async () => {
  const { state, seat, other } = await build({
    hand: ["K♣"],
    melds: [burraco, ["Q♦", "Q♣", "2♥"]],
    pozzettoTaken: true,
    opponentHand: ["A♥", "Joker"],
    opponentMelds: [["5♥", "5♣", "5♦"]],
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.ok(result.valid, JSON.stringify(result));
  const after = rules(result.state);
  // melds 7x5 + 10 + 10 + 10 + 20 = 85, clean burraco 200, closing 100
  // the other seat: melds 15, minus A 15 and Joker 30, minus 100 for no pozzetto
  assert.deepEqual(after.lastHandScores, { [seat]: 385, [other]: -130 });
  assert.deepEqual(after.totalScores, { [seat]: 385, [other]: -130 });
  assert.equal(after.hasDealt, false);
  assert.equal(after.dealNumber, 1);
  assert.equal(result.state.currentPlayer, null);
  assert.equal(result.state.winner, null);
});

test("a dirty Burraco burraco scores 100", async () => {
  const { state, seat, other } = await build({
    hand: ["K♣"],
    melds: [["3♠", "4♠", "Joker", "6♠", "7♠", "8♠", "9♠"]],
    pozzettoTaken: true,
    opponentHand: ["4♣"],
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.ok(result.valid, JSON.stringify(result));
  // melds 5+5+30+5+5+10+10 = 70, dirty burraco 100, closing 100
  assert.deepEqual(rules(result.state).lastHandScores, {
    [seat]: 270,
    [other]: -105,
  });
});

test("a Burraco seat can't close without a burraco", async () => {
  const { state, seat } = await build({
    hand: ["K♣"],
    melds: [["3♠", "4♠", "5♠"]],
    pozzettoTaken: true,
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /at least one burraco/);
});

test("a Burraco seat can't close by discarding a wild card", async () => {
  const { state, seat } = await build({
    hand: ["2♣"],
    melds: [burraco],
    pozzettoTaken: true,
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /discarding a wild card/);
});

test("a Burraco seat that has not taken its pozzetto takes it instead of closing", async () => {
  const { state, seat, other } = await build({
    hand: ["K♣"],
    melds: [burraco],
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(rules(result.state).hasDealt, true, "the hand goes on");
  assert.equal(result.state.currentPlayer, other);
});

test("a Burraco match ends when a seat passes 2000, and the higher total wins", async () => {
  const { state, seat, other } = await build({
    hand: ["K♣"],
    melds: [burraco],
    pozzettoTaken: true,
    opponentHand: ["4♣"],
    totalScores: { P1: 1800, P2: 1800 },
  });
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.ok(result.valid, JSON.stringify(result));
  // 7 spades 45 + clean 200 + closing 100 = 345; the other seat -105
  assert.deepEqual(rules(result.state).totalScores, {
    [seat]: 2145,
    [other]: 1695,
  });
  assert.equal(result.state.winner, seat);
  assert.equal(rules(result.state).phase, "ended");
  assert.equal(result.state.currentPlayer, null);
});

test("a Burraco match whose totals are level past 2000 is a tie", async () => {
  const { state, seat, other } = await build({
    hand: ["K♣"],
    melds: [burraco],
    pozzettoTaken: true,
    opponentHand: ["4♣"],
  });
  rules(state).totalScores = { [seat]: 1800, [other]: 2250 };
  const result = await move(
    state,
    seat,
    `${seat}-hand`,
    "discard",
    state.piles[`${seat}-hand`].cardIds
  );
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(rules(result.state).totalScores, {
    [seat]: 2145,
    [other]: 2145,
  });
  assert.equal(result.state.winner, null);
  assert.deepEqual(result.state.outcome, { kind: "tie" });
  assert.equal(rules(result.state).phase, "ended");
});

test("a Burraco hand ends at the discard after the third-last card is drawn", async () => {
  const { state, seat, other } = await build({
    hand: ["K♣", "4♦"],
    melds: [["3♠", "4♠", "5♠"]],
    opponentHand: ["4♣"],
    deckSize: 3,
    turnPhase: "must-draw",
  });
  const top = state.piles.deck.cardIds.at(-1)!;
  const drawn = await move(state, seat, "deck", `${seat}-hand`, [top]);
  assert.ok(drawn.valid, JSON.stringify(drawn));
  assert.equal(rules(drawn.state).terminalAfterDiscard, true);
  const discard = drawn.state.piles[`${seat}-hand`].cardIds.find(
    (id) => id !== top
  )!;
  const ended = await move(drawn.state, seat, `${seat}-hand`, "discard", [
    discard,
  ]);
  assert.ok(ended.valid, JSON.stringify(ended));
  assert.equal(ended.state.piles.deck.cardIds.length, 2);
  assert.equal(rules(ended.state).hasDealt, false);
  assert.equal(ended.state.currentPlayer, null);
  // nobody closed: melds minus hand minus 100 for each untaken pozzetto
  const kept = ended.state.piles[`${seat}-hand`].cardIds;
  assert.equal(kept.length, 2);
  assert.equal(rules(ended.state).lastHandScores[other], -105);
});

test("a Burraco seat can't draw from an empty deck", async () => {
  const { state, seat } = await build({
    hand: ["K♣"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const intent = {
    type: "move",
    gameId: state.gameId,
    playerId: seat,
    fromPileId: "deck",
    toPileId: `${seat}-hand`,
    cardId: 1,
  } as ClientIntent;
  const result = await stepIntent(state, [], intent);
  assert.equal(result.valid, false);
});
