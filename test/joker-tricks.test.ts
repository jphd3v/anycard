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
type Seat = (typeof SEATS)[number];

interface JokerRs {
  phase: string;
  tricksWon: Record<string, number>;
  handScores: Record<string, number>;
  gameScores: Record<string, number>;
}

/** A dealt hand 1 of set 1, dealer N, so E bids and leads first. */
async function dealt() {
  let state: GameState = {
    ...loadAndValidateGameConfig("joker", "JOKER-TRICKS"),
    gameId: "joker-tricks",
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
  state = stepped.state;
  return { state, events };
}

/** "As", "10h", "J1"/"J2" for the two Jokers. */
function cardId(state: GameState, code: string): number {
  const jokers = Object.entries(state.cards)
    .filter(([, card]) => card.rank === "Joker")
    .map(([id]) => Number(id))
    .sort((a, b) => a - b);
  if (code === "J1") return jokers[0];
  if (code === "J2") return jokers[1];
  const rank = code.slice(0, -1);
  const suit = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" }[
    code.slice(-1)
  ];
  const entry = Object.entries(state.cards).find(
    ([, card]) => card.rank === rank && card.suit === suit
  );
  assert.ok(entry, `card ${code}`);
  return Number(entry[0]);
}

interface Deal {
  trump: string | null;
  hands: Record<Seat, string[]>;
  bids?: Record<Seat, number>;
}

/** A play: a card, or a card then the Joker announcement. */
type Play = [Seat, string] | [Seat, string, string];

/**
 * Sets the hands, trump and bids, E to lead, and plays `plays` in order.
 * Returns the state after the last play, or the reason the last one was
 * refused when `lastRefused` is set.
 */
async function play(deal: Deal, plays: Play[], lastRefused = false) {
  const { state: base, events } = await dealt();
  const piles = structuredClone(base.piles);
  for (const pile of Object.values(piles)) pile.cardIds = [];
  const placed = new Set<number>();
  for (const seat of SEATS) {
    piles[`hand-${seat}`].cardIds = deal.hands[seat].map((code) => {
      const id = cardId(base, code);
      placed.add(id);
      return id;
    });
  }
  piles.deck.cardIds = Object.keys(base.cards)
    .map(Number)
    .filter((id) => !placed.has(id));
  const cardsThisHand = deal.hands.N.length;
  const bids = deal.bids ?? { E: 0, S: 0, W: 0, N: 1 };
  let state: GameState = {
    ...base,
    piles,
    currentPlayer: "E",
    rulesState: {
      ...(base.rulesState as object),
      phase: "playing",
      cardsThisHand,
      trumpSuit: deal.trump,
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
  const step = async (intent: Record<string, unknown>) =>
    stepIntent(state, events, {
      ...intent,
      gameId: state.gameId,
    } as ClientIntent);
  for (const [index, [seat, code, announce]] of plays.entries()) {
    const isLast = index === plays.length - 1;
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
    if (isLast && lastRefused) {
      assert.equal(stepped.valid, false, `${seat} ${code} is refused`);
      return { refusal: english(stepped.valid ? "" : stepped.reason) };
    }
    assert.ok(stepped.valid, `${seat} plays ${code} ${announce ?? ""}`);
    events.push(...stepped.engineEvents);
    state = stepped.state;
  }
  const rs = state.rulesState as JokerRs;
  return { rs, currentPlayer: state.currentPlayer, refusal: "" };
}

const winnerOf = (rs: JokerRs | undefined) =>
  Object.entries(rs!.tricksWon)
    .filter(([, n]) => n > 0)
    .map(([seat]) => seat);

test("Joker: a player holding the suit led must follow it", async () => {
  const { refusal } = await play(
    {
      trump: "spades",
      hands: {
        E: ["Ah", "7c"],
        S: ["Kd", "7h"],
        W: ["8h", "8c"],
        N: ["9h", "9c"],
      },
    },
    [
      ["E", "Ah"],
      ["S", "Kd"],
    ],
    true
  );
  assert.equal(refusal, "You must follow suit: Hearts.");
});

test("Joker: a player out of the suit led must trump if able", async () => {
  const { refusal } = await play(
    {
      trump: "spades",
      hands: {
        E: ["Ah", "7c"],
        S: ["Kd", "7s"],
        W: ["8h", "8c"],
        N: ["9h", "9c"],
      },
    },
    [
      ["E", "Ah"],
      ["S", "Kd"],
    ],
    true
  );
  assert.equal(refusal, "You must play a trump: Spades.");
});

test("Joker: the highest trump takes the trick", async () => {
  const { rs } = await play(
    {
      trump: "spades",
      hands: { E: ["Ah"], S: ["7s"], W: ["Qs"], N: ["Kh"] },
    },
    [
      ["E", "Ah"],
      ["S", "7s"],
      ["W", "Qs"],
      ["N", "Kh"],
    ]
  );
  assert.deepEqual(winnerOf(rs), ["W"]);
});

test("Joker: a Joker led must name a suit", async () => {
  const { refusal } = await play(
    {
      trump: "spades",
      hands: { E: ["J1"], S: ["7h"], W: ["8h"], N: ["9h"] },
    },
    [["E", "J1", "joker-high"]],
    true
  );
  assert.ok(refusal.length > 0, "leading a Joker without a suit is refused");
});

test("Joker: after a high Joker is led, the others must play their highest card of its suit", async () => {
  const { refusal } = await play(
    {
      trump: "spades",
      hands: {
        E: ["J1", "7c"],
        S: ["7h", "Kh"],
        W: ["8h", "8c"],
        N: ["9h", "9c"],
      },
    },
    [
      ["E", "J1", "joker-high-hearts"],
      ["S", "7h"],
    ],
    true
  );
  assert.equal(refusal, "Play your highest Hearts: K");
});

test("Joker: a high Joker led wins over the suit it named", async () => {
  const { rs } = await play(
    {
      trump: "spades",
      hands: { E: ["J1"], S: ["Ah"], W: ["Kh"], N: ["Qh"] },
    },
    [
      ["E", "J1", "joker-high-hearts"],
      ["S", "Ah"],
      ["W", "Kh"],
      ["N", "Qh"],
    ]
  );
  assert.deepEqual(winnerOf(rs), ["E"]);
});

test("Joker: a high Joker led in a plain suit loses to a trump", async () => {
  const { rs } = await play(
    {
      trump: "spades",
      hands: { E: ["J1"], S: ["Ah"], W: ["7s"], N: ["Qh"] },
    },
    [
      ["E", "J1", "joker-high-hearts"],
      ["S", "Ah"],
      ["W", "7s"],
      ["N", "Qh"],
    ]
  );
  assert.deepEqual(winnerOf(rs), ["W"]);
});

test("Joker: a high Joker led in the trump suit is not beaten by trumps", async () => {
  const { rs } = await play(
    {
      trump: "spades",
      hands: { E: ["J1"], S: ["As"], W: ["7s"], N: ["Qh"] },
    },
    [
      ["E", "J1", "joker-high-spades"],
      ["S", "As"],
      ["W", "7s"],
      ["N", "Qh"],
    ]
  );
  assert.deepEqual(winnerOf(rs), ["E"]);
});

test("Joker: a second high Joker beats the first", async () => {
  const { rs } = await play(
    {
      trump: "spades",
      hands: { E: ["J1"], S: ["J2"], W: ["Kd"], N: ["Qd"] },
    },
    [
      ["E", "J1", "joker-high-diamonds"],
      ["S", "J2", "joker-high"],
      ["W", "Kd"],
      ["N", "Qd"],
    ]
  );
  assert.deepEqual(winnerOf(rs), ["S"]);
});

test("Joker: a low Joker led wins when nobody follows its suit, trumps or plays high", async () => {
  const { rs } = await play(
    {
      trump: "spades",
      hands: { E: ["J1"], S: ["Ad"], W: ["Kc"], N: ["Qd"] },
    },
    [
      ["E", "J1", "joker-low-hearts"],
      ["S", "Ad"],
      ["W", "Kc"],
      ["N", "Qd"],
    ]
  );
  assert.deepEqual(winnerOf(rs), ["E"]);
});

test("Joker: a low Joker led loses to any card of its suit", async () => {
  const { rs } = await play(
    {
      trump: "spades",
      hands: { E: ["J1"], S: ["Ad"], W: ["7h"], N: ["Qd"] },
    },
    [
      ["E", "J1", "joker-low-hearts"],
      ["S", "Ad"],
      ["W", "7h"],
      ["N", "Qd"],
    ]
  );
  assert.deepEqual(winnerOf(rs), ["W"]);
});

test("Joker: a low Joker played to a trick is the lowest card", async () => {
  const { rs } = await play(
    {
      trump: null,
      hands: { E: ["6h"], S: ["J1"], W: ["7d"], N: ["8c"] },
    },
    [
      ["E", "6h"],
      ["S", "J1", "joker-low"],
      ["W", "7d"],
      ["N", "8c"],
    ]
  );
  assert.deepEqual(winnerOf(rs), ["E"]);
});

test("Joker scoring: bidding all tricks and taking them scores 100 a trick", async () => {
  const { rs } = await play(
    {
      trump: "spades",
      hands: {
        E: ["As", "Ks"],
        S: ["7h", "8h"],
        W: ["7d", "8d"],
        N: ["7c", "8c"],
      },
      bids: { E: 2, S: 0, W: 0, N: 1 },
    },
    [
      ["E", "As"],
      ["S", "7h"],
      ["W", "7d"],
      ["N", "7c"],
      ["E", "Ks"],
      ["S", "8h"],
      ["W", "8d"],
      ["N", "8c"],
    ]
  );
  assert.equal(rs!.phase, "hand-ended");
  // E bid all 2: 200. S and W bid 0 and took none: 50. N bid 1, took 0: 0.
  assert.deepEqual(rs!.handScores, { N: 0, E: 200, S: 50, W: 50 });
});

test("Joker scoring: another exact bid scores 50 a trick plus 50, a missed bid 10 a trick", async () => {
  const { rs } = await play(
    {
      trump: "spades",
      hands: {
        E: ["As", "7h"],
        S: ["Ah", "8h"],
        W: ["7d", "8d"],
        N: ["7c", "8c"],
      },
      bids: { E: 1, S: 0, W: 0, N: 0 },
    },
    [
      ["E", "As"],
      ["S", "8h"],
      ["W", "7d"],
      ["N", "7c"],
      ["E", "7h"],
      ["S", "Ah"],
      ["W", "8d"],
      ["N", "8c"],
    ]
  );
  // E bid 1, took 1: 100. S bid 0, took 1: 10. W and N made 0: 50.
  assert.deepEqual(rs!.handScores, { N: 50, E: 100, S: 10, W: 50 });
});

/** The last set ended; N presses Next set with these totals and successes. */
async function endOfGame(
  gameScores: Record<Seat, number>,
  setSuccesses: Record<Seat, number[]>
) {
  const { state: base, events } = await dealt();
  const state: GameState = {
    ...base,
    currentPlayer: "N",
    rulesState: {
      ...(base.rulesState as object),
      phase: "set-ended",
      currentSet: 4,
      currentHandInSet: 4,
      gameScores,
      setSuccesses,
    },
  };
  const stepped = await stepIntent(state, events, {
    type: "action",
    gameId: state.gameId,
    playerId: "N",
    action: "next-set",
  });
  assert.ok(stepped.valid, "next-set is accepted");
  return stepped.state;
}

test("Joker: making every bid of a set adds the set's best hand score", async () => {
  const state = await endOfGame(
    { N: 500, E: 600, S: 400, W: 300 },
    { N: [50, 100, 150, 50], E: [50, 100, 450], S: [], W: [] }
  );
  // N made all 4 hands of set 4: +150. E missed one: no bonus.
  assert.deepEqual((state.rulesState as JokerRs).gameScores, {
    N: 650,
    E: 600,
    S: 400,
    W: 300,
  });
  assert.equal(state.winner, "N");
  assert.equal(state.currentPlayer, null);
});

test("Joker: equal top totals after the 24th hand make the game a tie", async () => {
  const state = await endOfGame(
    { N: 500, E: 650, S: 400, W: 300 },
    { N: [50, 100, 150, 50], E: [], S: [], W: [] }
  );
  assert.deepEqual((state.rulesState as JokerRs).gameScores, {
    N: 650,
    E: 650,
    S: 400,
    W: 300,
  });
  assert.equal(state.winner, null);
  assert.equal(state.outcome?.kind, "tie");
});

test("Joker: in a 1-8 card hand the turned-up card lies face up on the table and names trumps", async () => {
  const { state } = await dealt();
  const turned = state.piles["trump-card"];
  assert.ok(turned, "trump-card pile");
  assert.equal(turned.visibility, "public");
  assert.equal(turned.cardIds?.length, 1);
  const card = state.cards[turned.cardIds![0]];
  const trump = (state.rulesState as { trumpSuit: string | null }).trumpSuit;
  assert.equal(card.rank === "Joker" ? null : card.suit, trump);
  for (const seat of SEATS) {
    assert.equal(state.piles[`hand-${seat}`].cardIds?.length, 1);
  }
});

test("a 9-card hand leaves the stock and trump unused until a deal uses them", async () => {
  const { state: base, events } = await dealt();
  const deal = async (state: GameState) => {
    const stepped = await stepIntent(state, events, {
      type: "action",
      gameId: state.gameId,
      playerId: "N",
      action: "deal",
    });
    assert.ok(stepped.valid, english(stepped.valid ? "" : stepped.reason));
    return stepped.state;
  };
  const dealing = (state: GameState, cardsThisHand: number): GameState => ({
    ...state,
    currentPlayer: "N",
    rulesState: {
      ...(state.rulesState as object),
      phase: "dealing",
      cardsThisHand,
    },
  });
  const nine = await deal(dealing(base, 9));
  assert.equal(nine.piles.deck.cardIds.length, 0);
  assert.equal(nine.pileProperties?.deck?.unused, true);
  assert.equal(nine.pileProperties?.["trump-card"]?.unused, true);
  const three = await deal(dealing(nine, 3));
  assert.equal(three.pileProperties?.deck?.unused, undefined);
  assert.equal(three.pileProperties?.["trump-card"]?.unused, undefined);
});
