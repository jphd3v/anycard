// Expected values come from Pagat's Rubber Bridge page
// (https://www.pagat.com/auctionwhist/bridge.html), not from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";
import { configureGameData } from "../backend/src/game-data.js";
import { fsGameData } from "../backend/src/game-data-fs.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { calculateDealScore } from "../backend/src/rules/impl/bridge.js";
import { stepIntent } from "./integration/runner/validate.js";

configureGameData(fsGameData);

type RulesState = Parameters<typeof calculateDealScore>[0];
type Strain = "clubs" | "diamonds" | "hearts" | "spades" | "no-trump";

function freshStanding(): RulesState {
  return {
    dealNumber: 1,
    contract: null,
    tricksNS: 0,
    tricksEW: 0,
    aboveNS: 0,
    belowNS: 0,
    aboveEW: 0,
    belowEW: 0,
    belowTotalNS: 0,
    belowTotalEW: 0,
    gamesNS: 0,
    gamesEW: 0,
    rubberFinished: false,
    result: null,
  } as RulesState;
}

/** Scores one hand on top of `state`, as the engine does after the play. */
function deal(
  state: RulesState,
  side: "NS" | "EW",
  level: number,
  strain: Strain,
  tricks: number,
  doubled = false
) {
  state.contract = {
    level,
    trumpSuit: strain,
    declarer: side === "NS" ? "N" : "E",
    declarerSide: side,
    targetTricks: level + 6,
    doubled,
    redoubled: false,
    honours: null,
  };
  state.tricksNS = side === "NS" ? tricks : 13 - tricks;
  state.tricksEW = 13 - state.tricksNS;
  calculateDealScore(state);
}

test("Pagat's sample rubber: we 1690, they 880, we win by 810 though they won the rubber", () => {
  const s = freshStanding();
  // (a) We bid 2 hearts and made 10 tricks: 60 below, 60 above.
  deal(s, "NS", 2, "hearts", 10);
  assert.equal(s.belowNS, 60);
  assert.equal(s.aboveNS, 60);
  // (b) They bid 4 spades, we doubled, they took 8: 100 + 200 to us.
  deal(s, "EW", 4, "spades", 8, true);
  assert.equal(s.aboveNS, 60 + 300);
  // (c) They bid 3 no trumps, made 10: 100 below for game, 30 above.
  deal(s, "EW", 3, "no-trump", 10);
  assert.equal(s.gamesEW, 1);
  assert.equal(s.aboveEW, 30);
  assert.equal(s.belowNS, 0, "a new line is drawn");
  // (d) They bid and made 3 spades: 90 below.
  deal(s, "EW", 3, "spades", 9);
  assert.equal(s.belowEW, 90);
  // (e) They bid 2 diamonds and made 6; vulnerable, we score 100 each.
  deal(s, "EW", 2, "diamonds", 6);
  assert.equal(s.aboveNS, 360 + 200);
  // (f) We bid 6 hearts doubled and made 13: 360 below, 100 overtrick,
  // 50 for making a doubled contract, 500 small slam.
  deal(s, "NS", 6, "hearts", 13, true);
  assert.equal(s.belowTotalNS, 60 + 360);
  assert.equal(s.aboveNS, 560 + 100 + 50 + 500);
  assert.equal(s.gamesNS, 1);
  assert.equal(s.belowEW, 0, "their 90 belonged to the previous game");
  // (g) They bid 1 no trump and took 8: 40 below, not a game.
  deal(s, "EW", 1, "no-trump", 8);
  assert.equal(s.belowEW, 40);
  assert.equal(s.gamesEW, 1);
  // (h) We bid 3 clubs and made exactly 9.
  deal(s, "NS", 3, "clubs", 9);
  assert.equal(s.belowNS, 60);
  // (i) They bid 3 hearts and made 9: second game and the rubber, 500.
  deal(s, "EW", 3, "hearts", 9);
  assert.equal(s.gamesEW, 2);
  assert.equal(s.rubberFinished, true);
  assert.equal(s.aboveNS + s.belowTotalNS, 1690);
  assert.equal(s.aboveEW + s.belowTotalEW, 880);
  assert.match(JSON.stringify(s.result), /NS/);
});

test("Doubled vulnerable undertricks: first 200, then 300 each; redoubled twice the doubled figures", () => {
  const cases: Array<[number, boolean, boolean, number]> = [
    // [down, vulnerable, redoubled, penalty]
    [1, false, false, 100],
    [3, false, false, 100 + 200 + 200],
    [5, false, false, 100 + 200 + 200 + 300 + 300],
    [1, true, false, 200],
    [4, true, false, 200 + 300 + 300 + 300],
    [4, false, true, 2 * (100 + 200 + 200 + 300)],
    [2, true, true, 2 * (200 + 300)],
  ];
  for (const [down, vulnerable, redoubled, penalty] of cases) {
    const s = freshStanding();
    if (vulnerable) s.gamesNS = 1;
    s.contract = {
      level: 4,
      trumpSuit: "spades",
      declarer: "N",
      declarerSide: "NS",
      targetTricks: 10,
      doubled: true,
      redoubled,
      honours: null,
    };
    s.tricksNS = 10 - down;
    s.tricksEW = 13 - s.tricksNS;
    calculateDealScore(s);
    assert.equal(s.aboveEW, penalty, JSON.stringify({ down, vulnerable }));
    assert.equal(s.aboveNS, 0);
  }
});

// The auction, played through the engine from dealer North.

async function auction(calls: string[]) {
  const loaded = loadAndValidateGameConfig("bridge", "SOURCE-1");
  let state: GameState = { ...loaded, gameId: "SOURCE-1" };
  const events: GameEvent[] = [];
  const act = async (playerId: string, action: string) => {
    const intent: ClientIntent = {
      type: "action",
      gameId: state.gameId,
      playerId,
      action,
    };
    const result = await stepIntent(state, events, intent);
    if (!result.valid) return false;
    events.push(...result.engineEvents);
    state = result.state;
    return true;
  };
  assert.ok(await act("N", "start-game"));
  assert.equal(state.currentPlayer, "N", "the dealer makes the first call");
  for (const call of calls) {
    assert.ok(await act(state.currentPlayer!, call), call);
  }
  return {
    state: () => state,
    rules: () => state.rulesState as RulesState,
    try: (call: string) => act(state.currentPlayer!, call),
  };
}

test("A bid must outrank the last: clubs, diamonds, hearts, spades, no trumps, and more tricks beat fewer", async () => {
  const a = await auction(["1S"]);
  assert.equal(await a.try("1H"), false);
  assert.equal(await a.try("1NT"), true);
  assert.equal(await a.try("1S"), false);
  assert.equal(await a.try("2C"), true);
});

test("Double only an opponent's bid not yet doubled; redouble only your side's doubled bid", async () => {
  const partner = await auction(["1H", "pass"]);
  assert.equal(await partner.try("double"), false, "South can't double North");
  const opponent = await auction(["1H", "pass", "pass"]);
  assert.equal(await opponent.try("redouble"), false, "nothing to redouble");
  assert.equal(await opponent.try("double"), true, "West doubles North");
  assert.equal(await opponent.try("double"), false, "already doubled");
  assert.equal(await opponent.try("redouble"), true, "North redoubles");
  assert.equal(await opponent.try("redouble"), false, "already redoubled");
  const wrongSide = await auction(["1H", "double"]);
  assert.equal(await wrongSide.try("pass"), true);
  assert.equal(await wrongSide.try("redouble"), false, "West's side doubled");
});

test("A new bid cancels earlier doubles and redoubles", async () => {
  const a = await auction(["1H", "double", "redouble", "2C", "pass"]);
  assert.equal(a.rules().bidding.highestBid?.doubled, undefined);
  assert.ok(await a.try("pass"));
  assert.ok(await a.try("pass"));
  assert.equal(a.rules().contract?.doubled, false);
  assert.equal(a.rules().contract?.redoubled, false);
});

test("A player who has passed may bid later", async () => {
  const a = await auction(["pass", "1C", "pass", "pass"]);
  assert.equal(await a.try("1D"), true, "North passed, then bids");
});

test("Three passes after a bid end the auction; the declarer is the first of the side to name the denomination", async () => {
  const a = await auction(["1H", "pass", "2H", "pass", "pass"]);
  assert.equal(a.rules().contract, null, "two passes do not end it");
  assert.ok(await a.try("pass"));
  const contract = a.rules().contract!;
  assert.equal(contract.level, 2);
  assert.equal(contract.trumpSuit, "hearts");
  assert.equal(contract.declarer, "N", "North named hearts first");
  const play = a.rules().play!;
  assert.equal(play.dummySeat, "S", "the declarer's partner is dummy");
  assert.equal(play.turnSeat, "E", "the player left of declarer leads");
});

test("If all four pass, the cards are thrown in and the next dealer deals", async () => {
  const a = await auction(["pass", "pass", "pass", "pass"]);
  const rules = a.rules();
  assert.equal(rules.dealerSeat, "E");
  assert.equal(rules.aboveNS, 0);
  assert.equal(rules.aboveEW, 0);
  assert.equal(rules.belowTotalNS, 0);
  assert.equal(a.state().currentPlayer, "E");
});
