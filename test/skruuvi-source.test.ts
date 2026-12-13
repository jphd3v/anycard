// Expected values come from the Helsinki Finnish Club's Handbook of Skruuvi
// (2016, linked from the rules) and Pagat's Skruuvi page, not from the code.
// All deals here are in the first set, where partners sit opposite (N+S).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";
import { configureGameData } from "../backend/src/game-data.js";
import { fsGameData } from "../backend/src/game-data-fs.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { legalIntentsForPlayer } from "../backend/src/rule-engine.js";
import { stepIntent } from "./integration/runner/validate.js";

configureGameData(fsGameData);

const SEATS = ["N", "E", "S", "W"] as const;
type Seat = (typeof SEATS)[number];

interface Rs {
  phase: string;
  dealer: Seat;
  mode: string;
  contract: Record<string, unknown> | null;
  mainPlayers: { bidder: Seat; partner: Seat } | null;
  lastDealDelta: Record<Seat, number>;
}

/** Starts deal `deal` (1-based) and returns helpers that drive it. */
async function startDeal(deal = 1) {
  const loaded = loadAndValidateGameConfig("skruuvi", `SOURCE-${deal}`);
  let state: GameState = {
    ...loaded,
    gameId: "source",
    rulesState: { ...(loaded.rulesState as object), dealNumber: deal - 1 },
  };
  const events: GameEvent[] = [];
  const apply = async (intent: ClientIntent) => {
    const stepped = await stepIntent(state, events, intent);
    if (!stepped.valid) return false;
    events.push(...stepped.engineEvents);
    state = stepped.state;
    return true;
  };
  const act = (seat: string, action: string) =>
    apply({ type: "action", gameId: state.gameId, playerId: seat, action });
  /** The seat on turn hands its first legal card to `toPile`. */
  const give = async (toPile: string) => {
    const seat = state.currentPlayer!;
    const move = legalIntentsForPlayer(state, events, seat).find(
      (intent) => intent.type === "move" && intent.toPileId === toPile
    );
    assert.ok(move, `${seat} can give a card to ${toPile}`);
    assert.ok(await apply(move));
  };
  /** Everyone presses Ready until the phase changes. */
  const readyAll = async () => {
    const phase = (state.rulesState as Rs).phase;
    while ((state.rulesState as Rs).phase === phase) {
      assert.ok(await act(state.currentPlayer!, "ready"));
    }
  };
  /** The seat on turn makes `call`; asserts it is that seat's turn. */
  const call = async (seat: Seat, action: string) => {
    assert.equal(state.currentPlayer, seat, `${seat} calls ${action}`);
    assert.ok(await act(seat, action), `${seat} may ${action}`);
  };
  assert.ok(await act("N", "start-game"));
  return {
    state: () => state,
    rs: () => state.rulesState as Rs,
    hand: (seat: Seat) => state.piles[`${seat}-hand`].cardIds.length,
    act,
    call,
    give,
    readyAll,
  };
}

test("The dealer bids first, and passing all round in the first round leads to All-pass Misère", async () => {
  const d = await startDeal();
  assert.equal(d.rs().dealer, "N");
  for (const seat of SEATS) await d.call(seat, "pass");
  assert.equal(d.rs().phase, "all-pass-exchange");
  assert.equal(d.rs().contract?.allPass, true);
});

test("In a Kitty deal of All-pass Misère the dealer deals the kitty one card to each player", async () => {
  const d = await startDeal();
  for (const seat of SEATS) assert.equal(d.hand(seat), 12);
  for (const seat of SEATS) await d.call(seat, "pass");
  for (const seat of SEATS) assert.equal(d.hand(seat), 13);
});

test("All-pass exchange: the left opponent and the dealer's partner hand one card each to their partners, who return one", async () => {
  const d = await startDeal();
  for (const seat of SEATS) await d.call(seat, "pass");
  assert.equal(d.state().currentPlayer, "E", "left of the dealer first");
  await d.give("W-hand");
  assert.equal(d.state().currentPlayer, "S", "then the dealer's partner");
  await d.give("N-hand");
  assert.equal(d.state().currentPlayer, "N", "the dealer returns one");
  await d.give("S-hand");
  assert.equal(d.state().currentPlayer, "W", "the right opponent returns one");
  await d.give("E-hand");
  for (const seat of SEATS) assert.equal(d.hand(seat), 13);
  assert.equal(d.rs().phase, "all-pass-doubling");
});

async function allPassToDoubling() {
  const d = await startDeal();
  for (const seat of SEATS) await d.call(seat, "pass");
  for (const to of ["W-hand", "N-hand", "S-hand", "E-hand"]) await d.give(to);
  return d;
}

test("All-pass doubling: the dealer is the first to double, then clockwise; the doubler's left opponent redoubles first, then the other", async () => {
  const d = await allPassToDoubling();
  await d.call("N", "pass");
  await d.call("E", "double");
  assert.equal(d.rs().contract?.multiplier, 2);
  await d.call("S", "pass");
  await d.call("N", "redouble");
  assert.equal(d.rs().contract?.multiplier, 3);
});

test("All-pass Misère: the player at the dealer's left makes the opening lead", async () => {
  const d = await allPassToDoubling();
  for (const seat of SEATS) await d.call(seat, "pass");
  await d.readyAll();
  assert.equal(d.rs().phase, "play");
  assert.equal(d.state().currentPlayer, "E");
});

test("The auction ends only when all players have passed twice: eight passes after the last bid", async () => {
  const d = await startDeal();
  await d.call("N", "pass");
  await d.call("E", "bid:1:spades");
  // N passed in the first round and may still bid.
  for (const seat of ["S", "W"] as const) await d.call(seat, "pass");
  await d.call("N", "bid:1:clubs");
  for (const seat of ["E", "S", "W", "N", "E", "S", "W"] as const) {
    await d.call(seat, "pass");
  }
  assert.equal(d.rs().phase, "auction", "seven passes do not end it");
  await d.call("N", "pass");
  assert.equal(d.rs().phase, "ready-auction");
  assert.deepEqual(d.rs().mainPlayers, { bidder: "N", partner: "S" });
});

test("A Kitty bid must be higher in level, or in rank: misère, spades, clubs, diamonds, hearts, grand", async () => {
  const d = await startDeal();
  await d.call("N", "bid:1:clubs");
  assert.equal(await d.act("E", "bid:1:spades"), false);
  assert.equal(await d.act("E", "bid:1:misere"), false);
  await d.call("E", "bid:1:hearts");
  await d.call("S", "bid:1:grand");
  await d.call("W", "bid:2:misere");
});

/** N bids 1 hearts, everyone passes twice, and the kitty is taken. */
async function kittyToExchange() {
  const d = await startDeal();
  await d.call("N", "bid:1:hearts");
  for (let i = 0; i < 8; i++) await d.call(SEATS[(i + 1) % 4], "pass");
  while (d.rs().phase.startsWith("ready")) await d.readyAll();
  return d;
}

test("The kitty bidder takes the kitty, hands four cards to the partner, who gives one card to each of the other three", async () => {
  const d = await kittyToExchange();
  assert.equal(d.hand("N"), 16, "the kitty is in the bidder's hand");
  for (let i = 0; i < 4; i++) await d.give("S-hand");
  assert.equal(d.hand("N"), 12);
  assert.equal(d.hand("S"), 16);
  for (const to of ["E-hand", "N-hand", "W-hand"]) await d.give(to);
  for (const seat of SEATS) assert.equal(d.hand(seat), 13);
  assert.equal(d.rs().phase, "extended-bidding");
});

async function kittyToExtendedBidding() {
  const d = await kittyToExchange();
  for (let i = 0; i < 4; i++) await d.give("S-hand");
  for (const to of ["E-hand", "N-hand", "W-hand"]) await d.give(to);
  return d;
}

test("Extended bids: the kitty bidder starts; the final contract must be at least level five", async () => {
  const d = await kittyToExtendedBidding();
  assert.equal(d.state().currentPlayer, "N");
  assert.equal(await d.act("N", "pass"), true);
  assert.equal(
    await d.act("S", "pass"),
    true,
    "a pass is allowed while bidding goes on"
  );
  assert.equal(await d.act("N", "pass"), true);
  assert.equal(
    await d.act("S", "pass"),
    false,
    "1 hearts cannot become the final contract"
  );
});

test("Extended bids end when each main player has passed twice; the last bidder is the declarer", async () => {
  const d = await kittyToExtendedBidding();
  await d.call("N", "bid:5:hearts");
  await d.call("S", "bid:5:grand");
  for (const seat of ["N", "S", "N"] as const) await d.call(seat, "pass");
  assert.equal(d.rs().phase, "extended-bidding");
  await d.call("S", "pass");
  assert.equal(d.rs().contract?.declarer, "S");
  assert.equal(d.rs().contract?.level, 5);
  assert.equal(d.rs().contract?.denomination, "grand");
  // The main side's opening bid was 1 hearts, below six: the defenders
  // exchange, the one to the declarer's left first.
  assert.equal(d.rs().phase, "defender-exchange-out");
  assert.equal(d.state().currentPlayer, "W");
  await d.give("E-hand");
  assert.equal(d.state().currentPlayer, "E");
  await d.give("W-hand");
  // Doubles: the defender to the declarer's left first, then the partner;
  // the main player to the doubler's left redoubles first.
  assert.equal(d.rs().phase, "doubling-def-left");
  await d.call("W", "pass");
  await d.call("E", "double");
  await d.call("S", "pass");
  await d.call("N", "redouble");
  assert.equal(d.rs().contract?.multiplier, 3, "a redouble triplicates");
  await d.readyAll();
  assert.equal(d.rs().phase, "play");
  assert.equal(d.state().currentPlayer, "W", "left of the declarer leads");
});

test("No defenders' exchange when the main side's opening bid was at six", async () => {
  const d = await startDeal();
  await d.call("N", "bid:6:spades");
  for (let i = 0; i < 8; i++) await d.call(SEATS[(i + 1) % 4], "pass");
  while (d.rs().phase.startsWith("ready")) await d.readyAll();
  for (let i = 0; i < 4; i++) await d.give("S-hand");
  for (const to of ["E-hand", "N-hand", "W-hand"]) await d.give(to);
  for (const seat of ["N", "S", "N", "S"] as const) await d.call(seat, "pass");
  assert.equal(d.rs().phase, "doubling-def-left");
  assert.equal(d.state().currentPlayer, "E");
});

test("Kotka: the opening bid is at least six, the declarer and partner swap four cards, and the defenders do not exchange", async () => {
  const d = await startDeal(5);
  assert.equal(d.rs().mode, "kotka");
  for (const seat of SEATS) assert.equal(d.hand(seat), 13);
  // Deal 5 is dealt by N again: the dealer moves on each deal.
  const dealer = d.rs().dealer;
  const first = d.state().currentPlayer as Seat;
  assert.equal(first, dealer);
  assert.equal(await d.act(first, "bid:5:grand"), false);
  // Kotka rank: spades, clubs, diamonds, hearts, misère, grand.
  await d.call(first, "bid:6:hearts");
  const second = d.state().currentPlayer as Seat;
  assert.equal(await d.act(second, "bid:6:diamonds"), false);
  await d.call(second, "bid:6:misere");
  const order = SEATS.slice(SEATS.indexOf(second)).concat(
    SEATS.slice(0, SEATS.indexOf(second))
  );
  for (let i = 0; i < 8; i++) await d.call(order[(i + 1) % 4], "pass");
  while (d.rs().phase.startsWith("ready")) await d.readyAll();
  const partner = order[2];
  for (let i = 0; i < 4; i++) await d.give(`${partner}-hand`);
  for (let i = 0; i < 4; i++) await d.give(`${second}-hand`);
  for (const seat of SEATS) assert.equal(d.hand(seat), 13);
  for (const seat of [second, partner, second, partner]) {
    await d.call(seat, "pass");
  }
  assert.equal(d.rs().phase, "doubling-def-left");
  assert.equal(d.state().currentPlayer, order[1]);
});

// Scoring of one last trick: the four cards of trick 13 decide the deal.

interface LastTrick {
  contract: Record<string, unknown>;
  /** Tricks N+S and E+W took in tricks 1-12, with no aces among them. */
  before: [number, number];
  /** The seat that wins trick 13 with the ace of clubs. */
  aceTo: Seat;
}

async function lastTrickScore(setup: LastTrick) {
  const d = await startDeal();
  for (const seat of SEATS) await d.call(seat, "pass");
  for (const to of ["W-hand", "N-hand", "S-hand", "E-hand"]) await d.give(to);
  for (const seat of SEATS) await d.call(seat, "pass");
  await d.readyAll();
  const base = d.state();
  const idOf = (rank: string) =>
    Number(
      Object.entries(base.cards).find(
        ([, card]) => card.rank === rank && card.suit === "clubs"
      )![0]
    );
  const cards: Record<Seat, number> = {
    N: idOf("2"),
    E: idOf("3"),
    S: idOf("4"),
    W: idOf("5"),
  };
  cards[setup.aceTo] = idOf("A");
  const used = new Set(Object.values(cards));
  const piles = structuredClone(base.piles);
  for (const pile of Object.values(piles)) pile.cardIds = [];
  piles.deck.cardIds = Object.keys(base.cards)
    .map(Number)
    .filter((id) => !used.has(id));
  for (const seat of SEATS) piles[`${seat}-hand`].cardIds = [cards[seat]];
  let state: GameState = {
    ...base,
    piles,
    currentPlayer: "N",
    rulesState: {
      ...(base.rulesState as object),
      contract: setup.contract,
      round: {
        trickNumber: 13,
        currentTrick: [],
        tricksNS: setup.before[0],
        tricksEW: setup.before[1],
        acePenaltyNS: 0,
        acePenaltyEW: 0,
        allPassTrickPenaltyNS: setup.contract.allPass ? setup.before[0] : 0,
        allPassTrickPenaltyEW: setup.contract.allPass ? setup.before[1] : 0,
      },
    },
  };
  const events: GameEvent[] = [];
  for (const seat of SEATS) {
    const stepped = await stepIntent(state, events, {
      type: "move",
      gameId: state.gameId,
      playerId: seat,
      fromPileId: `${seat}-hand`,
      toPileId: "table",
      cardId: cards[seat],
    });
    assert.ok(stepped.valid, `${seat} plays to trick 13`);
    events.push(...stepped.engineEvents);
    state = stepped.state;
  }
  const delta = (state.rulesState as Rs).lastDealDelta;
  assert.equal(delta.S, delta.N);
  assert.equal(delta.E, -delta.N);
  return delta.N;
}

const misere = (level: number, multiplier: number) => ({
  level,
  denomination: "misere",
  declarer: "N",
  side: "NS",
  multiplier,
  doubledBy: multiplier > 1 ? "E" : null,
  redoubledBy: multiplier > 2 ? "N" : null,
  allPass: false,
});

const allPass = (multiplier: number) => ({
  level: 0,
  denomination: "misere",
  declarer: null,
  side: null,
  multiplier,
  doubledBy: multiplier > 1 ? "N" : null,
  redoubledBy: multiplier > 2 ? "E" : null,
  allPass: true,
});

test("In misère an ace in a trick won costs that trick's number; doubling does not touch the aces", async () => {
  // 5 misère, doubled, made with two tricks: 10 x 2; the ace in trick 13
  // costs the main side 13.
  assert.equal(
    await lastTrickScore({
      contract: misere(5, 2),
      before: [1, 11],
      aceTo: "N",
    }),
    10 * 2 - 13
  );
  // 6 misère redoubled, made with one trick: 20 x 3, and the defenders'
  // ace in trick 13 counts against them.
  assert.equal(
    await lastTrickScore({
      contract: misere(6, 3),
      before: [1, 11],
      aceTo: "E",
    }),
    20 * 3 + 13
  );
});

test("All-pass Misère: each trick won is one minus point, an ace costs the trick's number, and a double multiplies only the tricks", async () => {
  // N+S 5 tricks; E+W 7 tricks plus trick 13 with the ace.
  const plain = await lastTrickScore({
    contract: allPass(1),
    before: [5, 7],
    aceTo: "W",
  });
  assert.equal(plain, -5 - -(8 + 13));
  const doubled = await lastTrickScore({
    contract: allPass(2),
    before: [5, 7],
    aceTo: "W",
  });
  assert.equal(doubled, -5 * 2 - -(8 * 2 + 13));
  const redoubled = await lastTrickScore({
    contract: allPass(3),
    before: [5, 7],
    aceTo: "S",
  });
  assert.equal(redoubled, -(6 * 3 + 13) - -(7 * 3));
});

test("Handbook tactics example: a made five-level contract scores 25, two doubled undertricks cost only 20", async () => {
  const contract = (level: number, multiplier: number) => ({
    ...misere(level, multiplier),
    denomination: "spades",
  });
  // 11 tricks for N+S: trick 13 goes to N.
  assert.equal(
    await lastTrickScore({
      contract: contract(5, 1),
      before: [10, 2],
      aceTo: "N",
    }),
    25
  );
  // Nine tricks: two undertricks, 5 + 5, doubled.
  assert.equal(
    await lastTrickScore({
      contract: contract(5, 2),
      before: [9, 3],
      aceTo: "E",
    }),
    -20
  );
});
