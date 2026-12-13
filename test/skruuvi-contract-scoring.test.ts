import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const { stepIntent } = await import("./integration/runner/validate.js");
const { createRandom, stringToSeed } =
  await import("../backend/src/util/random.js");

configureGameData(fsGameData);

const SEATS = ["N", "E", "S", "W"] as const;
type Seat = (typeof SEATS)[number];

type Rs = Record<string, unknown> & {
  phase: string;
  round: Record<string, unknown>;
  contract: Record<string, unknown>;
};

/** Plays seeded random moves of deal 1 until trick play starts. */
async function trickPlayOfDealOne() {
  const random = createRandom(stringToSeed("SKRUUVI-CONTRACT-SCORING"));
  let state: GameState = {
    ...loadAndValidateGameConfig("skruuvi", "SKRUUVI-CONTRACT-SCORING"),
    gameId: "contract-scoring",
  };
  const events: GameEvent[] = [];
  for (let step = 0; step < 500; step += 1) {
    if ((state.rulesState as Rs).phase === "play") break;
    const seats = state.currentPlayer ? [state.currentPlayer] : [...SEATS];
    const intents = seats.flatMap((seat) =>
      legalIntentsForPlayer(state, events, seat)
    );
    const intent = intents[Math.floor(random() * intents.length)];
    const stepped = await stepIntent(state, events, {
      ...intent,
      gameId: state.gameId,
    } as ClientIntent);
    assert.ok(stepped.valid);
    events.push(...stepped.engineEvents);
    state = stepped.state;
  }
  assert.equal((state.rulesState as Rs).phase, "play");
  return { state, events };
}

interface LastTrick {
  dealNumber?: number;
  level: number;
  denomination: string;
  multiplier?: 1 | 2 | 3;
  /** Tricks the side of N took in tricks 1-12. */
  tricksBefore: number;
  /** The seat whose card takes trick 13; N leads it. */
  lastTo: Seat;
  scores?: Record<Seat, number>;
}

/**
 * Sets a contract by N's side (NS in the deal's partnership mapping) at
 * trick 13 with no ace left, plays the last trick of four clubs and returns
 * the deal's score changes and the final state.
 */
async function scoreDeal(setup: LastTrick) {
  const { state: base, events } = await trickPlayOfDealOne();
  const idOf = (rank: string) =>
    Number(
      Object.entries(base.cards).find(
        ([, card]) => card.rank === rank && card.suit === "clubs"
      )![0]
    );
  const lastCards: Record<Seat, number> = {
    N: idOf("2"),
    E: idOf("3"),
    S: idOf("4"),
    W: idOf("6"),
  };
  lastCards[setup.lastTo] = idOf("K");
  const inHand = new Set(Object.values(lastCards));
  const piles = structuredClone(base.piles);
  const others = Object.keys(base.cards)
    .map(Number)
    .filter((id) => !inHand.has(id));
  for (const pile of Object.values(piles)) pile.cardIds = [];
  piles.deck.cardIds = others;
  for (const seat of SEATS) piles[`${seat}-hand`].cardIds = [lastCards[seat]];

  const rs = base.rulesState as Rs;
  const dealNumber = setup.dealNumber ?? 1;
  let state: GameState = {
    ...base,
    piles,
    currentPlayer: "N",
    rulesState: {
      ...rs,
      dealNumber,
      mode: "kitty",
      scores: setup.scores ?? { N: 0, E: 0, S: 0, W: 0 },
      contract: {
        level: setup.level,
        denomination: setup.denomination,
        declarer: "N",
        side: "NS",
        multiplier: setup.multiplier ?? 1,
        doubledBy: null,
        redoubledBy: null,
        allPass: false,
      },
      round: {
        trickNumber: 13,
        currentTrick: [],
        tricksNS: setup.tricksBefore,
        tricksEW: 12 - setup.tricksBefore,
        acePenaltyNS: 0,
        acePenaltyEW: 0,
        allPassTrickPenaltyNS: 0,
        allPassTrickPenaltyEW: 0,
      },
    },
  };
  // Each seat plays when its turn comes: the seating, and so the order of
  // play, changes with the set.
  for (let played = 0; played < 4; played += 1) {
    const seat = state.currentPlayer as Seat;
    const stepped = await stepIntent(state, events, {
      type: "move",
      gameId: state.gameId,
      playerId: seat,
      fromPileId: `${seat}-hand`,
      toPileId: "table",
      cardId: lastCards[seat],
    });
    assert.ok(stepped.valid, `${seat} plays to trick 13`);
    events.push(...stepped.engineEvents);
    state = stepped.state;
  }
  const after = state.rulesState as {
    lastDealDelta: Record<Seat, number>;
    scores: Record<Seat, number>;
  };
  return { delta: after.lastDealDelta, scores: after.scores, state };
}

/** N's side's score for the deal; the other side gets the opposite. */
async function mainSideScore(setup: LastTrick) {
  const { delta } = await scoreDeal(setup);
  assert.equal(delta.S, delta.N, "N and S score alike in deal 1");
  assert.equal(delta.E, -delta.N, "the defenders lose what the main side wins");
  assert.equal(delta.W, -delta.N);
  return delta.N;
}

const cases: Array<[string, LastTrick, number]> = [
  // Made misere: 10 / 20 / 35, 2 per spare trick below level 7.
  [
    "5 misere taking 2 tricks is made for 10",
    { level: 5, denomination: "misere", tricksBefore: 2, lastTo: "E" },
    10,
  ],
  [
    "5 misere taking 0 tricks earns 2 overtricks",
    { level: 5, denomination: "misere", tricksBefore: 0, lastTo: "E" },
    14,
  ],
  [
    "6 misere taking 1 trick is made for 20",
    { level: 6, denomination: "misere", tricksBefore: 0, lastTo: "N" },
    20,
  ],
  [
    "7 misere taking no trick is made for 35",
    { level: 7, denomination: "misere", tricksBefore: 0, lastTo: "E" },
    35,
  ],
  // Misere undertricks: first 10 / 15 / 20, then 5 each.
  [
    "5 misere one trick over loses 10",
    { level: 5, denomination: "misere", tricksBefore: 2, lastTo: "S" },
    -10,
  ],
  [
    "6 misere one trick over loses 15",
    { level: 6, denomination: "misere", tricksBefore: 1, lastTo: "N" },
    -15,
  ],
  [
    "7 misere one trick over loses 20",
    { level: 7, denomination: "misere", tricksBefore: 0, lastTo: "N" },
    -20,
  ],
  [
    "5 misere three tricks over loses 10 + 5 + 5",
    { level: 5, denomination: "misere", tricksBefore: 4, lastTo: "N" },
    -20,
  ],
  // Trump and grand undertricks: first 5 / 10 / 15, then 5 each.
  [
    "5 spades one short loses 5",
    { level: 5, denomination: "spades", tricksBefore: 10, lastTo: "E" },
    -5,
  ],
  [
    "6 hearts one short loses 10",
    { level: 6, denomination: "hearts", tricksBefore: 10, lastTo: "N" },
    -10,
  ],
  [
    "7 grand one short loses 15",
    { level: 7, denomination: "grand", tricksBefore: 12, lastTo: "E" },
    -15,
  ],
  [
    "7 grand three short loses 15 + 5 + 5",
    { level: 7, denomination: "grand", tricksBefore: 10, lastTo: "E" },
    -25,
  ],
  [
    "7 spades made with all 13 tricks scores 50, no overtrick",
    { level: 7, denomination: "spades", tricksBefore: 12, lastTo: "S" },
    50,
  ],
  // Double x2, redouble x3, on made and failed contracts alike.
  [
    "5 spades doubled, two short, loses (5 + 5) x 2",
    {
      level: 5,
      denomination: "spades",
      multiplier: 2,
      tricksBefore: 9,
      lastTo: "E",
    },
    -20,
  ],
  [
    "5 clubs redoubled with one overtrick scores (25 + 2) x 3",
    {
      level: 5,
      denomination: "clubs",
      multiplier: 3,
      tricksBefore: 11,
      lastTo: "N",
    },
    81,
  ],
];

for (const [name, setup, expected] of cases) {
  test(`Skruuvi scoring: ${name}`, async () => {
    assert.equal(await mainSideScore(setup), expected);
  });
}

test("Skruuvi: after deal 24 the highest total wins the match", async () => {
  // Deal 24 partners N with W. 5 spades made exactly: N and W +25.
  const { scores, state } = await scoreDeal({
    dealNumber: 24,
    level: 5,
    denomination: "spades",
    tricksBefore: 10,
    lastTo: "N",
    scores: { N: 0, E: 24, S: -100, W: -100 },
  });
  assert.deepEqual(scores, { N: 25, E: -1, S: -125, W: -75 });
  assert.equal(state.winner, "N");
  assert.equal(state.currentPlayer, null);
});

test("Skruuvi: equal top totals after deal 24 make the match a tie", async () => {
  const { scores, state } = await scoreDeal({
    dealNumber: 24,
    level: 5,
    denomination: "spades",
    tricksBefore: 10,
    lastTo: "N",
    scores: { N: 0, E: 50, S: -100, W: -100 },
  });
  assert.deepEqual(scores, { N: 25, E: 25, S: -125, W: -75 });
  assert.equal(state.winner, null);
  assert.equal(state.currentPlayer, null);
  assert.equal(state.outcome?.kind, "tie");
});
