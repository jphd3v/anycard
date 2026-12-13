// Expected values come from Pagat's Podkidnoy Durak page, not from the rule
// module.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

const RANKS = ["6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const SUITS = ["c", "d", "h", "s"];

/** Card id of e.g. "7h" or "10s" in the Durak deck. */
function id(card: string): number {
  const suit = SUITS.indexOf(card.slice(-1));
  const rank = RANKS.indexOf(card.slice(0, -1));
  assert.ok(suit >= 0 && rank >= 0, card);
  return suit * 9 + rank + 1;
}
const ids = (cards: string) => (cards ? cards.split(" ").map(id) : []);

type Attack = {
  attackCardId: number;
  attackRank: string;
  attackSuit: string;
  defenseCardId: number | null;
  defenseRank?: string;
  defenseSuit?: string;
};
type RulesState = {
  attackerId: string;
  defenderId: string;
  trumpSuit: string;
  bout: Attack[];
};
const rules = (state: GameState) => state.rulesState as RulesState;

async function deal(seed: string): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("durak", seed),
    gameId: "durak-source",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.valid);
  return started.state;
}

/**
 * A table mid-game with diamonds as trumps. `bout` lists attack/defence
 * pairs ("9s/Js", or "9s" for an unbeaten attack).
 */
async function table(options: {
  P1: string;
  P2: string;
  deck?: string;
  trump?: string;
  bout?: string[];
  attacker: string;
  sixHolder?: string;
}): Promise<GameState> {
  const state = structuredClone(await deal("DURAK-SOURCE-1"));
  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  state.piles["P1-hand"].cardIds = ids(options.P1);
  state.piles["P2-hand"].cardIds = ids(options.P2);
  state.piles.deck.cardIds = ids(options.deck ?? "");
  state.piles["trump-card"].cardIds = ids(options.trump ?? "");
  const bout: Attack[] = (options.bout ?? []).map((pair) => {
    const [attack, defence] = pair.split("/");
    state.piles.table.cardIds.push(id(attack));
    const entry: Attack = {
      attackCardId: id(attack),
      attackRank: state.cards[id(attack)].rank,
      attackSuit: state.cards[id(attack)].suit,
      defenseCardId: null,
    };
    if (defence) {
      state.piles.table.cardIds.push(id(defence));
      entry.defenseCardId = id(defence);
      entry.defenseRank = state.cards[id(defence)].rank;
      entry.defenseSuit = state.cards[id(defence)].suit;
    }
    return entry;
  });
  const placed = new Set(
    Object.values(state.piles).flatMap((pile) => pile.cardIds)
  );
  state.piles.discard.cardIds = Object.keys(state.cards)
    .map(Number)
    .filter((cardId) => !placed.has(cardId));
  const defender = options.attacker === "P1" ? "P2" : "P1";
  state.rulesState = {
    ...rules(state),
    trumpSuit: "diamonds",
    attackerId: options.attacker,
    defenderId: defender,
    bout,
    taking: false,
    trumpSixHolder: options.sixHolder ?? null,
  };
  state.currentPlayer = bout.some((attack) => attack.defenseCardId === null)
    ? defender
    : options.attacker;
  return state;
}

function playCard(state: GameState, card: string): ClientIntent {
  const playerId = state.currentPlayer!;
  return {
    type: "move",
    gameId: state.gameId,
    playerId,
    fromPileId: `${playerId}-hand`,
    toPileId: "table",
    cardId: id(card),
  };
}

const attempt = (state: GameState, card: string) =>
  stepIntent(state, [], playCard(state, card));

/** The player to move plays several cards to the table in one move. */
const attemptAll = (state: GameState, cards: string) =>
  stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: state.currentPlayer!,
    fromPileId: `${state.currentPlayer}-hand`,
    toPileId: "table",
    cardIds: ids(cards),
  });

const act = (state: GameState, playerId: string, action: string) =>
  stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId,
    action,
  });

const hand = (state: GameState, seat: string) =>
  [...state.piles[`${seat}-hand`].cardIds].sort((a, b) => a - b);
const sorted = (cards: string) => ids(cards).sort((a, b) => a - b);

test("deal: 'six cards each', the next card turned up for trumps, the talon on it", async () => {
  const state = await deal("DURAK-SOURCE-DEAL");
  assert.equal(state.piles["P1-hand"].cardIds.length, 6);
  assert.equal(state.piles["P2-hand"].cardIds.length, 6);
  assert.equal(state.piles["trump-card"].cardIds.length, 1);
  assert.equal(state.piles.deck.cardIds.length, 36 - 12 - 1);
  const trump = state.cards[state.piles["trump-card"].cardIds[0]];
  assert.equal(rules(state).trumpSuit, trump.suit);
});

test("'the holder of the lowest trump plays first': the six, else the seven, and so on", async () => {
  let checked = 0;
  for (let i = 0; i < 40; i += 1) {
    const state = await deal(`DURAK-SOURCE-FIRST-${i}`);
    const trumpSuit = rules(state).trumpSuit;
    const lowest = (seat: string) =>
      Math.min(
        ...state.piles[`${seat}-hand`].cardIds
          .map((cardId) => state.cards[cardId])
          .filter((card) => card.suit === trumpSuit)
          .map((card) => RANKS.indexOf(card.rank))
      );
    const [p1, p2] = [lowest("P1"), lowest("P2")];
    if (p1 === Infinity && p2 === Infinity) continue;
    checked += 1;
    assert.equal(rules(state).attackerId, p1 < p2 ? "P1" : "P2", `seed ${i}`);
    assert.equal(state.currentPlayer, rules(state).attackerId);
  }
  assert.ok(checked >= 30);
});

test("'The opening card need not be a trump'", async () => {
  const state = await table({
    P1: "Ac 6d",
    P2: "7c 8c",
    deck: "9c",
    attacker: "P1",
  });
  assert.ok((await attempt(state, "Ac")).valid);
});

test("'a trump can beat a non-trump even if the defender holds cards of the attacked suit'", async () => {
  const state = await table({
    P1: "6c 7c",
    P2: "Ks 7d",
    deck: "8c",
    bout: ["9s"],
    attacker: "P1",
  });
  assert.ok((await attempt(state, "7d")).valid);
  assert.ok((await attempt(state, "Ks")).valid);
});

test("'Each added attacking card must match the rank of any card already played in that bout', the defender's too", async () => {
  const state = await table({
    P1: "Jh Qc",
    P2: "6c 7c 8c",
    deck: "9c",
    bout: ["9s/Js"],
    attacker: "P1",
  });
  assert.ok((await attempt(state, "Jh")).valid);
  assert.equal((await attempt(state, "Qc")).valid, false);
});

test("'the total number of cards played by the attackers during a bout must never exceed six'", async () => {
  const state = await table({
    P1: "6s 7s",
    P2: "8s 9s 10s Js",
    deck: "Ac",
    bout: ["6c/7c", "6h/7h", "7d/8d", "8c/9c", "8h/9h", "9d/10d"],
    attacker: "P1",
  });
  assert.equal((await attempt(state, "6s")).valid, false);
});

test("'if the defender had fewer than six cards before the bout, the cards played by the attackers must not be more' than those", async () => {
  // P2 began the bout with 2 cards and beat both attacks.
  const state = await table({
    P1: "7s 8h",
    P2: "",
    deck: "Ac Kc",
    bout: ["7c/8c", "8d/9d"],
    attacker: "P1",
  });
  assert.equal((await attempt(state, "7s")).valid, false);
  // With 3 cards at the start and 1 left, a third attack may come.
  const three = await table({
    P1: "7s 8h",
    P2: "Ah",
    deck: "Ac Kc",
    bout: ["7c/8c", "8d/9d"],
    attacker: "P1",
  });
  assert.ok((await attempt(three, "7s")).valid);
});

test("'The defender does not attack next' after taking; a beaten bout makes the defender the attacker", async () => {
  const taking = await table({
    P1: "Qc Kc",
    P2: "6h 7h 8h",
    deck: "Ah Kh Qh 9h",
    bout: ["9c"],
    attacker: "P1",
  });
  const gaveUp = await stepIntent(taking, [], {
    type: "action",
    gameId: taking.gameId,
    playerId: "P2",
    action: "take",
  });
  assert.ok(gaveUp.valid);
  const taken = await stepIntent(gaveUp.state, [], {
    type: "action",
    gameId: taking.gameId,
    playerId: "P1",
    action: "done",
  });
  assert.ok(taken.valid);
  assert.equal(rules(taken.state).attackerId, "P1");

  const beaten = await table({
    P1: "Qc Kc",
    P2: "6h 7h 8h",
    deck: "Ah Kh Qh 9h",
    bout: ["9c/10c"],
    attacker: "P1",
  });
  const done = await stepIntent(beaten, [], {
    type: "action",
    gameId: beaten.gameId,
    playerId: "P1",
    action: "done",
  });
  assert.ok(done.valid);
  assert.equal(rules(done.state).attackerId, "P2");
  // "the attacker first ... the defender last": P1 refills to six and the
  // talon runs out before P2 draws.
  assert.deepEqual(
    done.state.piles["P1-hand"].cardIds,
    ids("Qc Kc Ah Kh Qh 9h")
  );
  assert.deepEqual(done.state.piles["P2-hand"].cardIds, ids("6h 7h 8h"));
});

test("'the game continues until only one player holds cards': then nothing more is played", async () => {
  // P2 beats the last attack with the last card, the talon empty: P1 is the
  // durak.
  const state = await table({
    P1: "Qc",
    P2: "Kh",
    bout: ["9h"],
    attacker: "P1",
  });
  const beaten = await stepIntent(state, [], playCard(state, "Kh"));
  assert.ok(beaten.valid);
  const over = beaten.state;
  assert.equal(over.winner, "P2");
  const late = await stepIntent(over, [], {
    type: "move",
    gameId: over.gameId,
    playerId: "P1",
    fromPileId: "P1-hand",
    toPileId: "table",
    cardId: id("Qc"),
  });
  assert.equal(late.valid, false);
});

test("'an attacker might begin by playing two sixes, rather than playing one six, waiting for it to be beaten'", async () => {
  const state = await table({
    P1: "6c 6h 9s",
    P2: "7c 7h Ks",
    deck: "Ac",
    attacker: "P1",
  });
  const led = await attemptAll(state, "6c 6h");
  assert.ok(led.valid);
  assert.deepEqual(
    rules(led.state).bout.map((attack) => attack.attackCardId),
    ids("6c 6h")
  );
  assert.equal(led.state.currentPlayer, "P2");
  // "provided that all are legal": a lead of two ranks is not.
  assert.equal((await attemptAll(state, "6c 9s")).valid, false);
});

test("several added attack cards at once must each match a rank in the bout and keep within the limits", async () => {
  const state = await table({
    P1: "9h 9c Jh",
    P2: "6c 7c",
    deck: "Ac",
    bout: ["9s/Js"],
    attacker: "P1",
  });
  assert.ok((await attemptAll(state, "9h Jh")).valid);
  // Three more attacks against a defender holding two cards.
  assert.equal((await attemptAll(state, "9h 9c Jh")).valid, false);
});

test("the defender beats the attack cards one at a time", async () => {
  const state = await table({
    P1: "Ac",
    P2: "7c 7h",
    deck: "Kc",
    bout: ["6c", "6h"],
    attacker: "P1",
  });
  assert.equal((await attemptAll(state, "7c 7h")).valid, false);
  const first = await attempt(state, "7c");
  assert.ok(first.valid);
  assert.equal(first.state.currentPlayer, "P2");
});

test("the six of trumps may be exchanged 'at any time before the talon is exhausted', on the opponent's turn too", async () => {
  // P1 attacked; it is P2's turn to defend.
  const state = await table({
    P1: "6d 7s",
    P2: "Js Qs",
    deck: "Ac",
    trump: "Kd",
    bout: ["9s"],
    attacker: "P1",
    sixHolder: "P1",
  });
  assert.equal(state.currentPlayer, "P2");
  const swapped = await act(state, "P1", "exchange-trump");
  assert.ok(swapped.valid);
  assert.deepEqual(hand(swapped.state, "P1"), sorted("7s Kd"));
  assert.deepEqual(swapped.state.piles["trump-card"].cardIds, ids("6d"));
  assert.equal(swapped.state.currentPlayer, "P2");
});

test("'Even if another player has already drawn the turned up trump, the player who drew the six can still demand to exchange it'", async () => {
  // P1's beaten bout ends; P1 draws the six from the talon, P2 the face-up
  // trump, which exhausts the talon. P2 attacks the next bout.
  const ended = await act(
    await table({
      P1: "Qs Ks As 8h 9h",
      P2: "Js 10s 9s 8s",
      deck: "6d",
      trump: "Ad",
      bout: ["6c/7c", "6h/7h"],
      attacker: "P1",
    }),
    "P1",
    "done"
  );
  assert.ok(ended.valid);
  assert.equal(ended.state.currentPlayer, "P2");
  assert.ok(hand(ended.state, "P2").includes(id("Ad")));
  // "provided that the bout after the one which exhausted the talon has not
  // yet begun": P1 exchanges before P2 attacks.
  const swapped = await act(ended.state, "P1", "exchange-trump");
  assert.ok(swapped.valid);
  assert.ok(hand(swapped.state, "P1").includes(id("Ad")));
  assert.ok(hand(swapped.state, "P2").includes(id("6d")));
  assert.ok(!hand(swapped.state, "P1").includes(id("6d")));

  // Once P2 has attacked, the next bout has begun: too late.
  const attacked = await attempt(ended.state, "8s");
  assert.ok(attacked.valid);
  assert.equal(
    (await act(attacked.state, "P1", "exchange-trump")).valid,
    false
  );
});
