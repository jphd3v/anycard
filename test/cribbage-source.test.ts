// Expected values come from Pagat's six-card cribbage page (its worked play
// examples, show examples and scoring tables), not from the rule module.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

const SUITS: Record<string, string> = {
  C: "clubs",
  D: "diamonds",
  H: "hearts",
  S: "spades",
};

function cardId(state: GameState, name: string): number {
  const rank = name.slice(0, -1);
  const suit = SUITS[name.slice(-1)];
  const card = Object.values(state.cards).find(
    (c) => c.rank === rank && c.suit === suit
  );
  assert.ok(card, name);
  return card.id;
}

interface Rs {
  phase: string;
  dealer: string;
  scores: Record<string, number>;
  playTotal: number;
}

const rulesOf = (s: GameState) => s.rulesState as Rs;
const scores = (s: GameState) => ({ ...rulesOf(s).scores });

async function dealt(): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("cribbage", "CRIB-SOURCE-1"),
    gameId: "crib-source",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.valid);
  return structuredClone(started.state);
}

/**
 * Lays out the named piles; every card not named goes to the deck. P1 deals,
 * so P2 is Pagat's non-dealer "A" and moves first.
 */
async function layOut(
  piles: Record<string, string[]>,
  rulesState: Record<string, unknown>
): Promise<GameState> {
  const state = await dealt();
  const named = new Set<number>();
  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  for (const [pileId, names] of Object.entries(piles)) {
    const ids = names.map((n) => cardId(state, n));
    ids.forEach((id) => named.add(id));
    state.piles[pileId].cardIds = ids;
  }
  state.piles["deck"].cardIds = Object.keys(state.cards)
    .map(Number)
    .filter((id) => !named.has(id));
  Object.assign(state.rulesState as object, {
    dealer: "P1",
    playCount: 0,
    playTotal: 0,
    lastPlayedBy: null,
    cannotPlay: [],
    currentRoundCards: [],
    ...rulesState,
  });
  state.currentPlayer = "P2";
  return state;
}

function playPhase(
  nonDealer: string[],
  dealer: string[],
  scores: Record<string, number> = { P1: 0, P2: 0 }
): Promise<GameState> {
  return layOut(
    {
      "P2-hand": nonDealer,
      "P1-hand": dealer,
      crib: ["AS", "3S", "AH", "3H"],
      starter: ["QH"],
    },
    {
      phase: "play",
      scores,
      starterSuit: "hearts",
      playedCardsByPlayer: { P1: [], P2: [] },
    }
  );
}

/** Plays a card, each seat that cannot play first saying Go. */
async function play(state: GameState, name: string): Promise<GameState> {
  let current = state;
  const id = cardId(current, name);
  const canPlay = (s: GameState) =>
    legalIntentsForPlayer(s, [], s.currentPlayer!).some(
      (i) => i.type === "move" && i.cardId === id
    );
  while (!canPlay(current)) {
    const seat = current.currentPlayer!;
    const legal = legalIntentsForPlayer(current, [], seat);
    assert.deepEqual(
      legal.map((i) => (i.type === "action" ? i.action : "move")),
      ["go"],
      `${seat} must say Go before ${name} is played`
    );
    const go = await stepIntent(current, [], legal[0]);
    assert.ok(go.valid);
    current = go.state;
  }
  const seat = current.currentPlayer!;
  const result = await stepIntent(current, [], {
    type: "move",
    gameId: current.gameId,
    playerId: seat,
    fromPileId: `${seat}-hand`,
    toPileId: "play",
    cardId: id,
  });
  assert.ok(result.valid, `${seat} plays ${name}`);
  return result.state;
}

async function playAll(state: GameState, names: string[]) {
  let s = state;
  const after: Record<string, number>[] = [];
  for (const n of names) {
    s = await play(s, n);
    after.push(scores(s));
  }
  return { state: s, after };
}

test("Pagat play example 1: A's 'pair of twos plus last card'; B's 'fifteen two', then '24 for 3 and 1 for last'", async () => {
  const start = await playPhase(
    ["KC", "KD", "2C", "2D"],
    ["9C", "6C", "7C", "8C"]
  );
  const { state, after } = await playAll(start, [
    "KC",
    "6C",
    "KD",
    "2C",
    "2D",
    "8C",
    "7C",
    "9C",
  ]);
  assert.deepEqual(after[4], { P1: 0, P2: 3 }, "30 for 3");
  assert.deepEqual(after[6], { P1: 2, P2: 3 }, "fifteen two");
  assert.deepEqual(after[7], { P1: 6, P2: 3 }, "24 for 3 and 1 for last");
  assert.equal(rulesOf(state).phase, "show");
});

test("Pagat play example 2: fifteen, pair, then the run 4-5-6 and one for last; A leads the new round and takes one for last", async () => {
  const start = await playPhase(
    ["10C", "10D", "9C", "6C"],
    ["7D", "6D", "5D", "4D"]
  );
  const { after } = await playAll(start, [
    "9C",
    "6D",
    "6C",
    "5D",
    "4D",
    "10C",
    "7D",
    "10D",
  ]);
  assert.deepEqual(after[1], { P1: 2, P2: 0 }, "fifteen two");
  assert.deepEqual(after[2], { P1: 2, P2: 2 }, "pair");
  assert.deepEqual(after[3], { P1: 2, P2: 2 }, "26");
  assert.deepEqual(
    after[4],
    { P1: 6, P2: 2 },
    "three for the run, one for last"
  );
  assert.deepEqual(after[7], { P1: 6, P2: 3 }, "the other 10 for one for last");
});

test("Pagat play example 3: 'no run is scored, because the 7 and 6 were played in the previous round'", async () => {
  const start = await playPhase(
    ["10C", "8C", "7C", "5C"],
    ["7D", "6D", "5D", "4D"]
  );
  const { after } = await playAll(start, ["8C", "7D", "7C", "6D", "5C"]);
  assert.deepEqual(after[1], { P1: 2, P2: 0 }, "fifteen two");
  assert.deepEqual(after[2], { P1: 2, P2: 2 }, "pair");
  assert.deepEqual(after[3], { P1: 2, P2: 2 }, "28");
  assert.deepEqual(
    after[4],
    { P1: 3, P2: 2 },
    "neither can play: B pegs one for last; A's 5 after the reset makes no run"
  );
});

test("'Thirty one for two', never also one for last; then the opponent of the last player leads", async () => {
  const start = await playPhase(
    ["10C", "5C", "2C", "3C"],
    ["10D", "6D", "4D", "9D"]
  );
  const { state, after } = await playAll(start, ["10C", "10D", "5C", "6D"]);
  assert.deepEqual(after[1], { P1: 2, P2: 0 }, "a pair of tens");
  assert.deepEqual(after[3], { P1: 4, P2: 0 }, "31 for 2 only");
  assert.equal(rulesOf(state).playTotal, 0);
  assert.equal(state.currentPlayer, "P2");
});

test("'A player who cannot play ... says Go, and the opponent keeps playing if able'", async () => {
  const start = await playPhase(
    ["10C", "KC", "QC", "JC"],
    ["10D", "AD", "2D", "9D"]
  );
  const s = await playAll(start, ["10C", "10D", "KC"]).then((r) => r.state);
  // At 30 P1 may only play the Ace.
  assert.deepEqual(
    legalIntentsForPlayer(s, [], "P1").map((i) =>
      i.type === "move" ? i.cardId : i.type
    ),
    [cardId(s, "AD")]
  );
  const go = (state: GameState, playerId: string) =>
    stepIntent(state, [], {
      type: "action",
      gameId: state.gameId,
      playerId,
      action: "go",
    });
  assert.equal((await go(s, "P1")).valid, false, "no Go while the Ace fits");
  // At 22, a Ten would make 32: P1 must say Go.
  const at22 = await playAll(
    await playPhase(["10C", "2C", "QC", "JC"], ["10D", "KD", "QD", "JD"]),
    ["10C", "10D", "2C"]
  ).then((r) => r.state);
  assert.equal(rulesOf(at22).playTotal, 22);
  assert.ok((await go(at22, "P1")).valid);
});

test("'A player with cards left after the other runs out keeps playing': after a Go they lead the new count", async () => {
  const start = await playPhase(["10C", "10D", "5C", "4C"], ["KH"]);
  let s = (await playAll(start, ["10C", "KH", "10D"])).state;
  // P1 has no cards: P1 says Go, then P2, unable to add the 5 to 30.
  for (const seat of ["P1", "P2"]) {
    assert.equal(s.currentPlayer, seat);
    const r = await stepIntent(s, [], {
      type: "action",
      gameId: s.gameId,
      playerId: seat,
      action: "go",
    });
    assert.ok(r.valid);
    s = r.state;
  }
  assert.deepEqual(scores(s), { P1: 0, P2: 1 }, "one for last");
  assert.equal(rulesOf(s).playTotal, 0);
  assert.equal(s.currentPlayer, "P2");
});

test("play pairs: 'Pair royal (third card of a rank): 6; double pair royal (fourth card): 12'", async () => {
  const start = await playPhase(
    ["4C", "4D", "AC", "AD"],
    ["4H", "4S", "2H", "2S"]
  );
  const { after } = await playAll(start, ["4C", "4H", "4D", "4S"]);
  assert.deepEqual(after[1], { P1: 2, P2: 0 });
  assert.deepEqual(after[2], { P1: 2, P2: 6 });
  assert.deepEqual(after[3], { P1: 14, P2: 6 });
});

test("play runs: 'scored by the card that completes it', in any order of play", async () => {
  const start = await playPhase(
    ["4C", "3C", "KC", "KD"],
    ["6D", "5D", "KH", "KS"]
  );
  const { after } = await playAll(start, ["4C", "6D", "3C", "5D"]);
  assert.deepEqual(after[2], { P1: 0, P2: 0 }, "4-6-3 is no run");
  assert.deepEqual(after[3], { P1: 4, P2: 0 }, "3-4-5-6 for 4");
});

test("'If the start card is a jack, the dealer immediately pegs 2'", async () => {
  const state = await dealt();
  const jack = cardId(state, "JH");
  const deck = state.piles["deck"].cardIds!;
  for (const seat of ["P1", "P2"]) {
    const hand = state.piles[`${seat}-hand`].cardIds!;
    const at = hand.indexOf(jack);
    if (at >= 0) hand[at] = deck.pop()!;
  }
  state.piles["deck"].cardIds = [jack, ...deck.filter((id) => id !== jack)];
  const dealer = rulesOf(state).dealer;
  let s = state;
  for (let i = 0; i < 4; i += 1) {
    const seat = s.currentPlayer!;
    const r = await stepIntent(s, [], {
      type: "move",
      gameId: s.gameId,
      playerId: seat,
      fromPileId: `${seat}-hand`,
      toPileId: "crib",
      cardId: s.piles[`${seat}-hand`].cardIds![0],
    });
    assert.ok(r.valid);
    s = r.state;
  }
  assert.deepEqual(s.piles["starter"].cardIds, [jack]);
  assert.equal(scores(s)[dealer], 2);
  assert.equal(scores(s)[dealer === "P1" ? "P2" : "P1"], 0);
});

/** The show about to be counted: P1 deals, so P2's hand counts first. */
function show(
  nonDealer: string[],
  dealer: string[],
  crib: string[],
  starter: string,
  scores: Record<string, number> = { P1: 0, P2: 0 }
): Promise<GameState> {
  return layOut(
    { play: [...nonDealer, ...dealer], crib, starter: [starter] },
    {
      phase: "show",
      scores,
      starterSuit: SUITS[starter.slice(-1)],
      ready: { P1: false, P2: false },
    }
  ).then((state) => {
    const ids = (names: string[]) => names.map((n) => cardId(state, n));
    Object.assign(state.rulesState as object, {
      playedCardsByPlayer: { P2: ids(nonDealer), P1: ids(dealer) },
    });
    return state;
  });
}

async function count(state: GameState): Promise<GameState> {
  let s = state;
  for (const seat of ["P2", "P1"]) {
    const r = await stepIntent(s, [], {
      type: "action",
      gameId: s.gameId,
      playerId: seat,
      action: "ready",
    });
    assert.ok(r.valid);
    s = r.state;
  }
  return s;
}

/** The non-dealer's show; the other hand and crib use cards none of the tests name. */
async function handScore(hand: string[], starter: string): Promise<number> {
  const s = await count(
    await show(
      hand,
      ["10S", "7S", "6D", "AD"],
      ["10H", "7H", "6C", "3H"],
      starter
    )
  );
  return scores(s).P2;
}

test("Pagat show: '7, 8, 8, K with a 9 starter scores 12'", async () => {
  assert.equal(await handScore(["7C", "8D", "8H", "KS"], "9C"), 12);
});

test("Pagat show: 'K, J, 5, 5 ... fifteen eight and a pair makes ten'", async () => {
  assert.equal(await handScore(["KC", "JD", "5H", "5S"], "AC"), 10);
});

test("show runs: 'a four-card run scores 4, not the two runs of three it contains'", async () => {
  // Run of 4, and fifteens 4+5+6 and 5+Q.
  assert.equal(await handScore(["3C", "4D", "5H", "6S"], "QC"), 8);
  // 3-3-4-5: two runs of three (6), a pair (2), fifteens 5+Q and 3+3+4+5.
  assert.equal(await handScore(["3C", "3D", "4H", "5S"], "QC"), 12);
});

test("show pairs: 'Pair: 2. Pair royal: 6. Four of a kind: 12'", async () => {
  assert.equal(await handScore(["9C", "9D", "2H", "8S"], "QC"), 2);
  assert.equal(await handScore(["9C", "9D", "9H", "2S"], "QC"), 6);
  assert.equal(await handScore(["9C", "9D", "9H", "9S"], "QC"), 12);
});

test("show flush: '4 if all four hand cards match. 5 if the start card matches too. Three hand cards plus start do not score'", async () => {
  // All even ranks, so no fifteens.
  assert.equal(await handScore(["2H", "4H", "6H", "8H"], "QC"), 4);
  assert.equal(await handScore(["2H", "4H", "6H", "8H"], "QH"), 5);
  assert.equal(await handScore(["2H", "4H", "6H", "8C"], "QH"), 0);
});

test("crib flush: '5 only if all four crib cards and the start card share a suit. Otherwise, no flush'", async () => {
  const dealer = ["2D", "4C", "8S", "KD"];
  const other = ["3C", "5D", "7S", "9D"];
  const crib = ["2H", "4H", "6H", "8H"];
  const flush = await count(await show(other, dealer, crib, "QH"));
  const none = await count(await show(other, dealer, crib, "QC"));
  assert.equal(scores(none).P1, 0);
  assert.equal(scores(flush).P1, 5);
});

test("'Nobs: 1 for holding the jack of the same suit as the start card'", async () => {
  // J+4+A and 2+4+8+A make two fifteens either way.
  assert.equal(await handScore(["JC", "2D", "4H", "8S"], "AC"), 5);
  assert.equal(await handScore(["JD", "2C", "4H", "8S"], "AC"), 4);
});

test("show order: 'non-dealer's hand first, then dealer's hand, then the crib'; reaching 121 ends the game there", async () => {
  const s = await count(
    await show(
      ["7C", "8D", "8H", "KS"],
      ["7D", "8C", "8S", "KH"],
      ["AS", "3S", "AH", "3H"],
      "9C",
      { P1: 118, P2: 118 }
    )
  );
  assert.equal(s.winner, "P2");
  assert.equal(scores(s).P1, 118, "the dealer's hand is not counted");
});

test("'The first player to reach or pass 121 wins. This can happen during play'", async () => {
  const start = await playPhase(
    ["10C", "AC", "2C", "3C"],
    ["4D", "6D", "9D", "KD"],
    { P1: 0, P2: 119 }
  );
  const { state } = await playAll(start, ["10C", "4D", "AC"]);
  assert.equal(scores(state).P2, 121, "fifteen two");
  assert.equal(state.winner, "P2");
  assert.deepEqual(legalIntentsForPlayer(state, [], "P1"), []);
});
