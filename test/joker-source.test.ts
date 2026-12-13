// Expected values come from Pagat's Joker page
// (https://www.pagat.com/exact/joker.html), not from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";
import { configureGameData } from "../backend/src/game-data.js";
import { fsGameData } from "../backend/src/game-data-fs.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { stepIntent } from "./integration/runner/validate.js";

configureGameData(fsGameData);

const SEATS = ["N", "E", "S", "W"] as const;
type Seat = (typeof SEATS)[number];

interface JokerRs {
  phase: string;
  handScores: Record<string, number>;
  tricksWon: Record<string, number>;
}

/** Hand 1 of set 1 dealt by N, so E bids and leads first. */
async function dealt() {
  const state: GameState = {
    ...loadAndValidateGameConfig("joker", "JOKER-SOURCE"),
    gameId: "joker-source",
  };
  const events: GameEvent[] = [];
  const stepped = await stepIntent(state, events, {
    type: "action",
    gameId: state.gameId,
    playerId: "N",
    action: "start-game",
  });
  assert.ok(stepped.valid);
  events.push(...stepped.engineEvents);
  return { state: stepped.state, events };
}

/** "As", "10h", "J1"/"J2" for the two Jokers. */
function cardId(state: GameState, code: string): number {
  const jokers = Object.entries(state.cards)
    .filter(([, card]) => card.rank === "Joker")
    .map(([id]) => Number(id))
    .sort((a, b) => a - b);
  if (code === "J1") return jokers[0];
  if (code === "J2") return jokers[1];
  const suit = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" }[
    code.slice(-1)
  ];
  const entry = Object.entries(state.cards).find(
    ([, card]) => card.rank === code.slice(0, -1) && card.suit === suit
  );
  assert.ok(entry, `card ${code}`);
  return Number(entry[0]);
}

type Play = [Seat, string] | [Seat, string, string];

/**
 * Deals `hands` with spades trumps and `bids`, E to lead, and plays
 * `plays`. With `lastRefused` the last play must be refused.
 */
async function play(
  hands: Record<Seat, string[]>,
  bids: Record<Seat, number>,
  plays: Play[],
  lastRefused = false
) {
  const { state: base, events } = await dealt();
  const piles = structuredClone(base.piles);
  for (const pile of Object.values(piles)) pile.cardIds = [];
  const placed = new Set<number>();
  for (const seat of SEATS) {
    piles[`hand-${seat}`].cardIds = hands[seat].map((code) => {
      const id = cardId(base, code);
      placed.add(id);
      return id;
    });
  }
  piles.deck.cardIds = Object.keys(base.cards)
    .map(Number)
    .filter((id) => !placed.has(id));
  let state: GameState = {
    ...base,
    piles,
    currentPlayer: "E",
    rulesState: {
      ...(base.rulesState as object),
      phase: "playing",
      cardsThisHand: hands.N.length,
      trumpSuit: "spades",
      bids: (["E", "S", "W", "N"] as const).map((player) => ({
        player,
        bid: bids[player],
      })),
      currentTrick: [],
      leadSuit: null,
      tricksWon: {},
      handScores: {},
    },
  };
  const step = (intent: Record<string, unknown>) =>
    stepIntent(state, events, {
      ...intent,
      gameId: state.gameId,
    } as ClientIntent);
  for (const [index, [seat, code, announce]] of plays.entries()) {
    let stepped = await step({
      type: "move",
      playerId: seat,
      fromPileId: `hand-${seat}`,
      toPileId: "trick",
      cardId: cardId(state, code),
    });
    if (stepped.valid && announce) {
      events.push(...stepped.engineEvents);
      state = stepped.state;
      stepped = await step({
        type: "action",
        playerId: seat,
        action: announce,
      });
    }
    if (lastRefused && index === plays.length - 1) {
      assert.equal(stepped.valid, false, `${seat} ${code} is refused`);
      return null;
    }
    assert.ok(stepped.valid, `${seat} plays ${code} ${announce ?? ""}`);
    events.push(...stepped.engineEvents);
    state = stepped.state;
  }
  return state.rulesState as JokerRs;
}

// Four cards each, spades trumps; E takes all four tricks.
const E_TAKES_FOUR: Record<Seat, string[]> = {
  E: ["As", "Ks", "Qs", "Js"],
  S: ["7h", "8h", "9h", "10h"],
  W: ["7d", "8d", "9d", "10d"],
  N: ["7c", "8c", "9c", "10c"],
};
const FOUR_TRICKS: Play[] = [0, 1, 2, 3].flatMap((i) =>
  SEATS.slice(1)
    .concat("N")
    .map((seat): Play => [seat, E_TAKES_FOUR[seat][i]])
);

// E takes the three spade tricks, then S takes the fourth with the Ah.
const E_TAKES_THREE: Record<Seat, string[]> = {
  E: ["As", "Ks", "Qs", "7h"],
  S: ["8h", "9h", "10h", "Ah"],
  W: ["7d", "8d", "9d", "10d"],
  N: ["7c", "8c", "9c", "10c"],
};
const THREE_THEN_ONE: Play[] = [0, 1, 2, 3].flatMap((i) =>
  (["E", "S", "W", "N"] as const).map((seat): Play => [
    seat,
    E_TAKES_THREE[seat][i],
  ])
);

test("Four cards each: bid 4 and win 4 scores 400; bid 3 and win 4 scores 40", async () => {
  const all = await play(E_TAKES_FOUR, { E: 4, S: 0, W: 1, N: 0 }, FOUR_TRICKS);
  assert.equal(all!.handScores.E, 400);
  const over = await play(
    E_TAKES_FOUR,
    { E: 3, S: 0, W: 0, N: 0 },
    FOUR_TRICKS
  );
  assert.equal(over!.handScores.E, 40);
});

test("Four cards each: bid 3 and win 3 scores 200; bid 4 and win 3 scores 30", async () => {
  const exact = await play(
    E_TAKES_THREE,
    { E: 3, S: 1, W: 1, N: 0 },
    THREE_THEN_ONE
  );
  assert.equal(exact!.handScores.E, 200);
  assert.equal(exact!.handScores.S, 100, "bid 1, won 1: 50 + 50");
  const under = await play(
    E_TAKES_THREE,
    { E: 4, S: 0, W: 0, N: 1 },
    THREE_THEN_ONE
  );
  assert.equal(under!.handScores.E, 30);
});

test("A pass that loses every trick scores 50; a bid of one or more that takes none scores nothing", async () => {
  const rs = await play(E_TAKES_FOUR, { E: 4, S: 0, W: 1, N: 2 }, FOUR_TRICKS);
  assert.equal(rs!.handScores.S, 50);
  assert.equal(rs!.handScores.W, 0);
  assert.equal(rs!.handScores.N, 0);
});

test("A player who passes and wins two tricks scores 20", async () => {
  const rs = await play(
    {
      E: ["As", "Ks", "7h", "8h"],
      S: ["Ah", "Kh", "7d", "8d"],
      W: ["9d", "10d", "Jd", "Qd"],
      N: ["7c", "8c", "9c", "10c"],
    },
    { E: 2, S: 0, W: 0, N: 0 },
    [
      ["E", "As"],
      ["S", "7d"],
      ["W", "9d"],
      ["N", "7c"],
      ["E", "Ks"],
      ["S", "8d"],
      ["W", "10d"],
      ["N", "8c"],
      ["E", "7h"],
      ["S", "Ah"],
      ["W", "Jd"],
      ["N", "9c"],
      ["S", "Kh"],
      ["W", "Qd"],
      ["N", "10c"],
      ["E", "8h"],
    ]
  );
  assert.equal(rs!.tricksWon.S, 2);
  assert.equal(rs!.handScores.S, 20);
  assert.equal(rs!.handScores.E, 150, "bid 2, won 2: 2 x 50 + 50");
});

test("A Joker may be played instead of following suit", async () => {
  await play(
    { E: ["Ah"], S: ["Kh", "J2"], W: ["8h"], N: ["9h"] },
    { E: 1, S: 0, W: 0, N: 1 },
    [
      ["E", "Ah"],
      ["S", "J2", "joker-low"],
    ]
  );
});

test("A Joker led low: the others follow its suit but need not play their lowest card", async () => {
  await play(
    { E: ["J1", "7c"], S: ["7h", "Kh"], W: ["8h", "8c"], N: ["9h", "9c"] },
    { E: 1, S: 0, W: 0, N: 0 },
    [
      ["E", "J1", "joker-low-hearts"],
      ["S", "Kh"],
    ]
  );
});

test("A Joker led low: a player who cannot follow its suit must trump if able", async () => {
  await play(
    { E: ["J1", "7c"], S: ["7s", "8d"], W: ["8h", "8c"], N: ["9h", "9c"] },
    { E: 1, S: 0, W: 0, N: 0 },
    [
      ["E", "J1", "joker-low-hearts"],
      ["S", "8d"],
    ],
    true
  );
});

test("A Joker led high in a plain suit: a player with none of that suit must trump if able", async () => {
  await play(
    { E: ["J1", "7c"], S: ["7s", "8d"], W: ["8h", "8c"], N: ["9h", "9c"] },
    { E: 1, S: 0, W: 0, N: 0 },
    [
      ["E", "J1", "joker-high-hearts"],
      ["S", "8d"],
    ],
    true
  );
});

test("A Joker led high in trumps: a player with no trumps may play any card", async () => {
  await play(
    { E: ["J1", "7c"], S: ["7h", "8d"], W: ["8h", "8c"], N: ["9h", "9c"] },
    { E: 1, S: 0, W: 0, N: 0 },
    [
      ["E", "J1", "joker-high-spades"],
      ["S", "8d"],
    ]
  );
});

test("The holder of the other Joker may play it instead of their highest card of the suit named", async () => {
  await play(
    { E: ["J1", "7c"], S: ["Kh", "J2"], W: ["8h", "8c"], N: ["9h", "9c"] },
    { E: 1, S: 0, W: 0, N: 0 },
    [
      ["E", "J1", "joker-high-hearts"],
      ["S", "J2", "joker-high"],
    ]
  );
});

test("Two cards each, two passes and a bid of 1: the dealer may bid 0 or 2, but not 1", async () => {
  const { state: base, events } = await dealt();
  const state: GameState = {
    ...base,
    currentPlayer: "N",
    rulesState: {
      ...(base.rulesState as object),
      phase: "bidding",
      cardsThisHand: 2,
      bids: [
        { player: "E", bid: 0 },
        { player: "S", bid: 0 },
        { player: "W", bid: 1 },
      ],
    },
  };
  const bid = async (n: number) =>
    (
      await stepIntent(state, events, {
        type: "action",
        gameId: state.gameId,
        playerId: "N",
        action: `bid-${n}`,
      })
    ).valid;
  assert.equal(await bid(1), false);
  assert.equal(await bid(0), true);
  assert.equal(await bid(2), true);
});
