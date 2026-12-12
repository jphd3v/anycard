import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

// Durak positions from the rules text, set up directly on the table with
// diamonds as trumps.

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
  taking?: boolean;
  trumpSixHolder?: string | null;
};
const rules = (state: GameState) => state.rulesState as RulesState;

function fresh(): GameState {
  return {
    ...loadAndValidateGameConfig("durak", "DURAK-TABLE-1"),
    gameId: "table",
  };
}

/**
 * A table mid-game. `bout` lists attack/defence pairs ("9s/Js", or "9s" for
 * an unbeaten attack); the first stock card is drawn first.
 */
async function table(options: {
  P1: string;
  P2: string;
  deck?: string;
  trump?: string;
  bout?: string[];
  attacker: string;
  current?: string;
  sixHolder?: string;
}): Promise<GameState> {
  const started = await stepIntent(fresh(), [], {
    type: "action",
    gameId: "table",
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.valid);
  const state = structuredClone(started.state);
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
  state.currentPlayer =
    options.current ??
    (bout.some((attack) => attack.defenseCardId === null)
      ? defender
      : options.attacker);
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
const action = (
  state: GameState,
  name: "done" | "take" | "exchange-trump"
): ClientIntent => ({
  type: "action",
  gameId: state.gameId,
  playerId: state.currentPlayer!,
  action: name,
});

async function play(state: GameState, intent: ClientIntent) {
  const result = await stepIntent(state, [], intent);
  assert.ok(
    result.valid,
    `${JSON.stringify(intent)}: ${JSON.stringify(!result.valid && result.reason)}`
  );
  return result.state;
}

async function refused(state: GameState, intent: ClientIntent, reason: string) {
  const result = await stepIntent(state, [], intent);
  assert.equal(result.valid, false, JSON.stringify(intent));
  const said = JSON.stringify(result.reason);
  assert.ok(said.includes(reason), `${said} names ${reason}`);
}

const pile = (state: GameState, pileId: string) => state.piles[pileId].cardIds;

test("with no trump in either hand, P1 attacks first", async () => {
  const state = fresh();
  // Twelve non-trumps on top, a diamond at the bottom to set trumps.
  const top = ids("6c 7c 8c 9c 10c Jc 6h 7h 8h 9h 10h Jh");
  const rest = state.piles.deck.cardIds.filter(
    (cardId) => !top.includes(cardId) && cardId !== id("6d")
  );
  state.piles.deck.cardIds = [...top, ...rest, id("6d")];
  const started = await play(state, {
    type: "action",
    gameId: state.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.equal(rules(started).trumpSuit, "diamonds");
  assert.equal(rules(started).attackerId, "P1");
  assert.equal(started.currentPlayer, "P1");
});

test("a further attack must match a rank on the table", async () => {
  const state = await table({
    P1: "Qc Ks",
    P2: "6c 7c",
    deck: "8c 9c",
    bout: ["9s/Js"],
    attacker: "P1",
  });
  await refused(state, playCard(state, "Qc"), "rank already on the table");
});

test("the defender must beat with a higher card of the suit or a trump", async () => {
  const state = await table({
    P1: "6c 7c",
    P2: "8s Ah 6d",
    deck: "8c 9c",
    bout: ["9s"],
    attacker: "P1",
  });
  await refused(state, playCard(state, "8s"), "can't beat");
  await refused(state, playCard(state, "Ah"), "can't beat");
  const beaten = await play(state, playCard(state, "6d"));
  assert.equal(beaten.currentPlayer, "P1");
});

test("a trump attack is beaten only by a higher trump", async () => {
  const state = await table({
    P1: "6c 7c",
    P2: "Ac 7d Qd",
    deck: "8c 9c",
    bout: ["9d"],
    attacker: "P1",
  });
  await refused(state, playCard(state, "Ac"), "can't beat");
  await refused(state, playCard(state, "7d"), "can't beat");
  await play(state, playCard(state, "Qd"));
});

test("a bout has at most six attacks", async () => {
  const state = await table({
    P1: "6s 7s",
    P2: "8s 9s 10s",
    deck: "Ac",
    bout: ["6c/7c", "6h/7h", "7d/8d", "8c/9c", "8h/9h", "9d/10d"],
    attacker: "P1",
  });
  await refused(state, playCard(state, "6s"), "at most 6");
});

test("no attack while the defender has no cards left to meet it", async () => {
  const state = await table({
    P1: "6s 7s",
    P2: "",
    deck: "Ac Kc",
    bout: ["6c/7c"],
    attacker: "P1",
  });
  await refused(state, playCard(state, "6s"), "more cards than the defender");
});

test("Done needs at least one attack, all of them beaten", async () => {
  const state = await table({
    P1: "6s 7s",
    P2: "8s 9s",
    deck: "Ac",
    attacker: "P1",
  });
  await refused(state, action(state, "done"), "every attack card is beaten");
});

test("Done discards the table, the attacker draws first, the trump card last, and the defender attacks next", async () => {
  const state = await play(
    await table({
      P1: "6s 7s 8s 9s 10s",
      P2: "Js Qs Ks As",
      deck: "Ac Kc",
      trump: "6d",
      bout: ["6c/7c", "6h/7h"],
      attacker: "P1",
    }),
    { type: "action", gameId: "table", playerId: "P1", action: "done" }
  );
  assert.deepEqual(pile(state, "table"), []);
  for (const card of ["6c", "7c", "6h", "7h"]) {
    assert.ok(pile(state, "discard").includes(id(card)), card);
  }
  assert.deepEqual(pile(state, "P1-hand"), ids("6s 7s 8s 9s 10s Ac"));
  assert.deepEqual(pile(state, "P2-hand"), ids("Js Qs Ks As Kc 6d"));
  assert.deepEqual(pile(state, "deck"), []);
  assert.deepEqual(pile(state, "trump-card"), []);
  assert.equal(rules(state).attackerId, "P2");
  assert.equal(rules(state).defenderId, "P1");
  assert.equal(state.currentPlayer, "P2");
});

test("Take puts the table into the defender's hand and the attacker attacks again", async () => {
  const state = await play(
    await table({
      P1: "6s 7s 8s 9s",
      P2: "Js Qs",
      deck: "Ac Kc Qc",
      bout: ["6c/7c", "6h"],
      attacker: "P1",
    }),
    { type: "action", gameId: "table", playerId: "P2", action: "take" }
  ).then((giving) => play(giving, action(giving, "done")));
  assert.deepEqual(pile(state, "P1-hand"), ids("6s 7s 8s 9s Ac Kc"));
  assert.deepEqual(pile(state, "P2-hand"), ids("Js Qs 6c 7c 6h Qc"));
  assert.deepEqual(pile(state, "deck"), []);
  assert.equal(rules(state).attackerId, "P1");
  assert.equal(state.currentPlayer, "P1");
});

test("with the stock empty, the defender who beats with the last card is safe and the attacker is the Durak", async () => {
  const state = await play(
    await table({ P1: "6s 7s", P2: "Jc", bout: ["9c"], attacker: "P1" }),
    {
      type: "move",
      gameId: "table",
      playerId: "P2",
      fromPileId: "P2-hand",
      toPileId: "table",
      cardId: id("Jc"),
    }
  );
  assert.equal(state.winner, "P2");
  assert.deepEqual(state.outcome, { kind: "won", winners: ["P2"] });
  assert.equal(state.currentPlayer, null);
});

test("with the stock empty, an attacker who plays the last card waits for the bout to end", async () => {
  const start = await table({ P1: "9c", P2: "Jc 6s", attacker: "P1" });
  const state = await play(start, playCard(start, "9c"));
  assert.equal(state.winner, null);
  assert.equal(state.currentPlayer, "P2");

  const taken = await play(state, action(state, "take"));
  assert.equal(taken.winner, "P1");
  assert.deepEqual(pile(taken, "P2-hand"), ids("Jc 6s 9c"));
});

test("with the stock empty, beating the last attack with the last card is a draw", async () => {
  const start = await table({ P1: "9c", P2: "Jc", attacker: "P1" });
  const attacked = await play(start, playCard(start, "9c"));
  const state = await play(attacked, playCard(attacked, "Jc"));
  assert.equal(state.winner, "DRAW");
  assert.deepEqual(state.outcome, { kind: "tie" });
});

test("cards remaining in the stock keep the game going when a hand empties", async () => {
  const start = await table({
    P1: "6s 7s",
    P2: "Jc",
    deck: "Ac Kc Qc Jh Qh",
    bout: ["9c"],
    attacker: "P1",
  });
  const state = await play(start, playCard(start, "Jc"));
  // The defender has nothing left to meet another attack, so the bout ends.
  assert.equal(state.winner, null);
  assert.deepEqual(pile(state, "P1-hand"), ids("6s 7s Ac Kc Qc Jh"));
  assert.deepEqual(pile(state, "P2-hand"), ids("Qh"));
  assert.equal(rules(state).attackerId, "P2");
  assert.equal(state.currentPlayer, "P2");
});

test("after the defender gives up, the attacker may add cards of ranks on the table before the defender takes", async () => {
  const start = await table({
    P1: "9s 6h Qc",
    P2: "Js Qs As",
    deck: "Ac Kc Qh 6s 7s 8s",
    bout: ["6c/7c", "9c"],
    attacker: "P1",
  });
  const giving = await play(start, action(start, "take"));
  assert.equal(giving.currentPlayer, "P1");
  assert.equal(rules(giving).taking, true);
  assert.deepEqual(pile(giving, "P2-hand"), ids("Js Qs As"));
  await refused(giving, playCard(giving, "Qc"), "rank already on the table");
  await refused(giving, { ...action(giving, "take"), playerId: "P2" }, "turn");

  const added = await play(giving, playCard(giving, "9s"));
  assert.equal(added.currentPlayer, "P1");
  const more = await play(added, playCard(added, "6h"));
  // The defender holds three cards and faces three unbeaten attacks: the
  // limit is reached, so the defender takes at once.
  assert.equal(rules(more).taking, false);
  assert.deepEqual(pile(more, "P2-hand"), ids("Js Qs As 6c 7c 9c 9s 6h"));
  assert.deepEqual(pile(more, "P1-hand"), ids("Qc Ac Kc Qh 6s 7s"));
  assert.equal(rules(more).attackerId, "P1");
  assert.equal(more.currentPlayer, "P1");
});

test("the attacker may decline to add more and let the defender take", async () => {
  const start = await table({
    P1: "9s Qc",
    P2: "Js Qs As",
    deck: "Ac Kc",
    bout: ["9c"],
    attacker: "P1",
  });
  const giving = await play(start, action(start, "take"));
  const taken = await play(giving, action(giving, "done"));
  assert.deepEqual(pile(taken, "P2-hand"), ids("Js Qs As 9c"));
  assert.deepEqual(pile(taken, "P1-hand"), ids("9s Qc Ac Kc"));
  assert.equal(taken.currentPlayer, "P1");
});

test("no additions once six attacks are on the table: the defender takes at once", async () => {
  const start = await table({
    P1: "6s 7s",
    P2: "Js Qs As Ks 10s 9s",
    deck: "Ac",
    bout: ["6c/7c", "6h/7h", "7d/8d", "8c/9c", "8h/9h", "9d"],
    attacker: "P1",
  });
  const taken = await play(start, action(start, "take"));
  assert.equal(taken.currentPlayer, "P1");
  assert.equal(pile(taken, "P2-hand").length, 17);
  assert.deepEqual(pile(taken, "table"), []);
});

test("the holder of the six of trumps may exchange it for the face-up trump", async () => {
  const start = await table({
    P1: "6d 7s",
    P2: "Js Qs",
    deck: "Ac",
    trump: "Kd",
    attacker: "P1",
    sixHolder: "P1",
  });
  const swapped = await play(start, action(start, "exchange-trump"));
  assert.deepEqual(pile(swapped, "P1-hand"), ids("7s Kd"));
  assert.deepEqual(pile(swapped, "trump-card"), ids("6d"));
  assert.equal(swapped.currentPlayer, "P1");
  await refused(swapped, action(swapped, "exchange-trump"), "six of trumps");
});

test("only the player dealt or drawing the six of trumps may exchange it, and only while the talon lasts", async () => {
  const notHolder = await table({
    P1: "6d 7s",
    P2: "Js Qs",
    deck: "Ac",
    trump: "Kd",
    attacker: "P1",
  });
  await refused(
    notHolder,
    action(notHolder, "exchange-trump"),
    "six of trumps"
  );
  const noTalon = await table({
    P1: "6d 7s",
    P2: "Js Qs",
    attacker: "P1",
    sixHolder: "P1",
  });
  await refused(noTalon, action(noTalon, "exchange-trump"), "six of trumps");
});

test("drawing the six of trumps from the talon lets that player exchange it", async () => {
  const state = await play(
    await table({
      P1: "6s 7s 8s 9s 10s",
      P2: "Js Qs Ks As",
      deck: "6d Kc Qc",
      trump: "Ad",
      bout: ["6c/7c", "6h/7h"],
      attacker: "P1",
    }),
    { type: "action", gameId: "table", playerId: "P1", action: "done" }
  );
  assert.equal(rules(state).trumpSixHolder, "P1");
  assert.equal(state.currentPlayer, "P2");
});

test("the six of trumps played to the table can no longer be exchanged", async () => {
  const start = await table({
    P1: "6d 7s",
    P2: "Js 6s",
    deck: "Ac",
    trump: "Kd",
    attacker: "P1",
    sixHolder: "P1",
  });
  const attacked = await play(start, playCard(start, "6d"));
  assert.equal(rules(attacked).trumpSixHolder, null);
});
