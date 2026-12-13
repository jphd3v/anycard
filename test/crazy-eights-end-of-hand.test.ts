import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

type Step = Awaited<ReturnType<typeof stepIntent>>;

/** Card id by short name: "8C" is the Eight of clubs, "10H" the Ten of hearts. */
function cardId(state: GameState, name: string): number {
  const suits: Record<string, string> = {
    C: "clubs",
    D: "diamonds",
    H: "hearts",
    S: "spades",
  };
  const rank = name.slice(0, -1);
  const suit = suits[name.slice(-1)];
  const card = Object.values(state.cards).find(
    (c) => c.rank === rank && c.suit === suit
  );
  assert.ok(card, name);
  return card.id;
}

/**
 * Exactly one of `P1`, `P2` and `deck` is "rest": the cards not named
 * elsewhere. Every card lies in a hand, the stock or the discard pile, so an
 * empty stock with nothing to reshuffle leaves 51 cards in the two hands.
 */
interface Position {
  P1: string[] | "rest";
  P2: string[] | "rest";
  /** Bottom first; the last card is the top discard. */
  discard: string[];
  /** Bottom first. */
  deck: string[] | "rest";
  toMove: "P1" | "P2";
  rulesState?: Record<string, unknown>;
}

/** A dealt hand rearranged to `position`. */
async function setUp(position: Position): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("crazy-eights", "END-OF-HAND-1"),
    gameId: "end-of-hand",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);
  const ids = (names: string[] | "rest") =>
    names === "rest" ? null : names.map((name) => cardId(state, name));
  const named: Record<string, number[] | null> = {
    "P1-hand": ids(position.P1),
    "P2-hand": ids(position.P2),
    discard: ids(position.discard),
    deck: ids(position.deck),
  };
  const placed = new Set(Object.values(named).flatMap((list) => list ?? []));
  const rest = Object.keys(state.cards)
    .map(Number)
    .filter((id) => !placed.has(id));
  for (const [pileId, list] of Object.entries(named)) {
    state.piles[pileId].cardIds = list ?? rest;
  }
  const top = state.cards[named.discard!.at(-1)!];
  Object.assign(state.rulesState as object, {
    phase: "playing",
    currentSuit: top.suit,
    pendingSuitPlayer: null,
    pendingSuitNextPlayer: null,
    lastCardPending: null,
    drawPenalty: 0,
    drawPenaltySuit: null,
    ...position.rulesState,
  });
  state.currentPlayer = position.toMove;
  return state;
}

const play = (state: GameState, playerId: string, name: string) =>
  stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId,
    fromPileId: `${playerId}-hand`,
    toPileId: "discard",
    cardId: cardId(state, name),
  });

const draw = (state: GameState, playerId: string) => {
  const deck = state.piles.deck.cardIds;
  return stepIntent(
    state,
    [] as GameEvent[],
    deck.length === 0
      ? { type: "action", gameId: state.gameId, playerId, action: "draw" }
      : {
          type: "move",
          gameId: state.gameId,
          playerId,
          fromPileId: "deck",
          toPileId: `${playerId}-hand`,
          cardId: deck.at(-1),
        }
  );
};

const action = (state: GameState, playerId: string, name: string) =>
  stepIntent(state, [] as GameEvent[], {
    type: "action",
    gameId: state.gameId,
    playerId,
    action: name,
  });

function accepted(result: Step): GameState {
  assert.ok(
    result.valid,
    result.valid ? "" : `refused: ${english(result.reason)}`
  );
  return result.state;
}

function refused(result: Step, reason: RegExp) {
  assert.equal(result.valid, false, "the move is refused");
  if (!result.valid) assert.match(english(result.reason), reason);
}

const rules = (state: GameState) =>
  state.rulesState as {
    phase: string;
    drawPenalty: number;
    pendingSuitPlayer: string | null;
    lastCardPending: string | null;
    scores: Record<string, number>;
  };

const hand = (state: GameState, playerId: string) =>
  state.piles[`${playerId}-hand`].cardIds;

for (const special of ["8C", "2C", "QC"]) {
  test(`crazy-eights: a winning ${special} ends the hand without its effect`, async () => {
    const state = await setUp({
      P1: [special],
      P2: ["8D", "KS", "5H"],
      discard: ["9C"],
      deck: "rest",
      toMove: "P1",
    });
    const after = accepted(await play(state, "P1", special));
    assert.equal(after.winner, "P1");
    assert.equal(after.currentPlayer, null);
    assert.equal(rules(after).phase, "game-over");
    assert.equal(rules(after).pendingSuitPlayer, null);
    assert.equal(rules(after).drawPenalty, 0);
    // Eight 50 + King 10 + Five 5.
    assert.equal(rules(after).scores.P2, 65);
    assert.deepEqual(legalIntentsForPlayer(after, [], "P2"), []);
  });
}

test("crazy-eights: the loser's cards score 50 an Eight, 10 a face card, face value, Ace 1", async () => {
  const state = await setUp({
    P1: ["9H"],
    P2: ["8S", "JD", "QD", "KD", "10S", "2S", "AS"],
    discard: ["9C"],
    deck: "rest",
    toMove: "P1",
  });
  const after = accepted(await play(state, "P1", "9H"));
  assert.equal(after.winner, "P1");
  assert.deepEqual(rules(after).scores, { P1: 0, P2: 50 + 30 + 10 + 2 + 1 });
});

test("crazy-eights: a Two makes the next player draw two, and the turn passes", async () => {
  const state = await setUp({
    P1: ["2C", "5H", "6H"],
    P2: ["7C", "KS", "4D"],
    discard: ["9C"],
    deck: "rest",
    toMove: "P1",
  });
  const afterTwo = accepted(await play(state, "P1", "2C"));
  assert.equal(rules(afterTwo).drawPenalty, 2);
  assert.equal(afterTwo.currentPlayer, "P2");
  refused(await play(afterTwo, "P2", "7C"), /Play a Two of your own/);
  const top2 = afterTwo.piles.deck.cardIds.slice(-2).reverse();
  const afterDraw = accepted(await draw(afterTwo, "P2"));
  assert.equal(hand(afterDraw, "P2").length, 5);
  assert.deepEqual(hand(afterDraw, "P2").slice(-2), top2);
  assert.equal(rules(afterDraw).drawPenalty, 0);
  assert.equal(afterDraw.currentPlayer, "P1");
});

test("crazy-eights: stacked Twos make the next player draw four", async () => {
  const state = await setUp({
    P1: ["2C", "5H", "6H"],
    P2: ["2H", "KS", "4D"],
    discard: ["9C"],
    deck: "rest",
    toMove: "P1",
  });
  const afterTwo = accepted(await play(state, "P1", "2C"));
  const afterStack = accepted(await play(afterTwo, "P2", "2H"));
  assert.equal(rules(afterStack).drawPenalty, 4);
  assert.equal(afterStack.currentPlayer, "P1");
  const afterDraw = accepted(await draw(afterStack, "P1"));
  assert.equal(hand(afterDraw, "P1").length, 6);
  assert.equal(rules(afterDraw).drawPenalty, 0);
  assert.equal(afterDraw.currentPlayer, "P2");
});

test("crazy-eights: an Eight may not be played on a pending Two", async () => {
  const state = await setUp({
    P1: ["8H", "5H"],
    P2: ["3C"],
    discard: ["2C"],
    deck: "rest",
    toMove: "P1",
    rulesState: { drawPenalty: 2, drawPenaltySuit: "clubs" },
  });
  refused(await play(state, "P1", "8H"), /Play a Two of your own/);
});

test("crazy-eights: on an Eight only the named suit or another Eight follows", async () => {
  const state = await setUp({
    P1: ["8C", "9C", "5H", "4D"],
    P2: ["3S", "7D"],
    discard: ["8D"],
    deck: "rest",
    toMove: "P1",
    rulesState: { currentSuit: "hearts" },
  });
  // The Eight's own suit and rank no longer count.
  refused(await play(state, "P1", "4D"), /same suit or rank/);
  refused(await play(state, "P1", "9C"), /same suit or rank/);
  accepted(await play(state, "P1", "5H"));
  accepted(await play(state, "P1", "8C"));
});

test("crazy-eights: a player down to one card calls Last card and is not penalised", async () => {
  const state = await setUp({
    P1: ["5C", "6H"],
    P2: ["7C", "KS"],
    discard: ["9C"],
    deck: "rest",
    toMove: "P1",
  });
  refused(
    await action(state, "P1", "call-last-card"),
    /Only the player with one card left/
  );
  const afterPlay = accepted(await play(state, "P1", "5C"));
  assert.equal(rules(afterPlay).lastCardPending, "P1");
  const afterCall = accepted(await action(afterPlay, "P1", "call-last-card"));
  assert.equal(rules(afterCall).lastCardPending, null);
  assert.equal(afterCall.currentPlayer, "P2");
  const afterP2 = accepted(await play(afterCall, "P2", "7C"));
  assert.deepEqual(hand(afterP2, "P1"), [cardId(state, "6H")]);
});

test("crazy-eights: drawing is allowed while holding a playable card", async () => {
  const state = await setUp({
    P1: ["5C", "6H"],
    P2: ["7C", "KS"],
    discard: ["9C"],
    deck: "rest",
    toMove: "P1",
  });
  const after = accepted(await draw(state, "P1"));
  assert.equal(hand(after, "P1").length, 3);
  assert.equal(after.currentPlayer, "P2");
});

test("crazy-eights: with nothing to reshuffle, a player who can play may not draw", async () => {
  const state = await setUp({
    P1: ["5C", "6H"],
    P2: "rest",
    discard: ["9C"],
    deck: [],
    toMove: "P1",
  });
  refused(await draw(state, "P1"), /The stock is empty/);
});

test("crazy-eights: with nothing to reshuffle, a player who cannot play presses Draw and passes", async () => {
  const state = await setUp({
    P1: ["5H", "6H"],
    P2: "rest",
    discard: ["9C"],
    deck: [],
    toMove: "P1",
  });
  const legal = legalIntentsForPlayer(state, [], "P1");
  assert.deepEqual(
    legal.map((intent) => (intent.type === "action" ? intent.action : "move")),
    ["draw"]
  );
  const after = accepted(await draw(state, "P1"));
  assert.equal(after.currentPlayer, "P2");
  assert.equal(after.winner, null);
  assert.equal(rules(after).phase, "playing");
  assert.deepEqual(hand(after, "P1"), [
    cardId(state, "5H"),
    cardId(state, "6H"),
  ]);
  accepted(await play(after, "P2", "7C"));
});

/**
 * A Two's penalty can't be drawn from an empty stock with nothing to
 * reshuffle (a missed Last card call can take the last cards first). The
 * player without a Two presses Draw and passes, and the penalty lapses: the
 * Two's own player is not left facing it and plays on as usual.
 */
test("crazy-eights: a Two penalty that can't be drawn lapses when the player passes", async () => {
  const state = await setUp({
    P1: "rest",
    P2: ["5D", "KS"],
    discard: ["2C"],
    deck: [],
    toMove: "P2",
    rulesState: { drawPenalty: 2, drawPenaltySuit: "clubs" },
  });
  const after = accepted(await draw(state, "P2"));
  assert.equal(after.winner, null);
  assert.equal(after.currentPlayer, "P1");
  assert.equal(rules(after).drawPenalty, 0);
  assert.equal(hand(after, "P2").length, 2);
  accepted(await play(after, "P1", "9C"));
});

test("crazy-eights: a player holding a Two must play it on an undrawable penalty", async () => {
  const state = await setUp({
    P1: "rest",
    P2: ["2D", "KS"],
    discard: ["2C"],
    deck: [],
    toMove: "P2",
    rulesState: { drawPenalty: 2, drawPenaltySuit: "clubs" },
  });
  refused(await draw(state, "P2"), /The stock is empty/);
  const after = accepted(await play(state, "P2", "2D"));
  assert.equal(rules(after).drawPenalty, 4);
});

test("crazy-eights: Pagat deals 'seven each if there are only two players' and turns the next card to start the discard pile", async () => {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("crazy-eights", "END-OF-HAND-1"),
    gameId: "deal",
  };
  const dealt = accepted(await action(fresh, "P1", "start-game"));
  assert.equal(hand(dealt, "P1").length, 7);
  assert.equal(hand(dealt, "P2").length, 7);
  assert.equal(dealt.piles.discard.cardIds.length, 1);
  assert.equal(dealt.piles.deck.cardIds.length, 52 - 14 - 1);
});

test("crazy-eights: a legal play matches the top card's rank or suit; anything else is refused", async () => {
  const state = await setUp({
    P1: ["9H", "5C", "4D", "KS"],
    P2: ["7C", "KH"],
    discard: ["9C"],
    deck: "rest",
    toMove: "P1",
  });
  refused(await play(state, "P1", "4D"), /same suit or rank/);
  const byRank = accepted(await play(state, "P1", "9H"));
  assert.equal(byRank.currentPlayer, "P2");
  accepted(await play(state, "P1", "5C"));
});

test("crazy-eights: an Eight 'may be played on any card' and its player nominates a suit", async () => {
  const state = await setUp({
    P1: ["8H", "5C", "4D"],
    P2: ["7C", "KH"],
    discard: ["9S"],
    deck: "rest",
    toMove: "P1",
  });
  const after = accepted(await play(state, "P1", "8H"));
  assert.equal(rules(after).pendingSuitPlayer, "P1");
});

test("crazy-eights: with two players a Queen gives the same player another turn", async () => {
  const state = await setUp({
    P1: ["QC", "5C", "4D"],
    P2: ["7C", "KH"],
    discard: ["9C"],
    deck: "rest",
    toMove: "P1",
  });
  const after = accepted(await play(state, "P1", "QC"));
  assert.equal(after.currentPlayer, "P1");
  accepted(await play(after, "P1", "5C"));
});

for (const [card, name] of [
  ["AC", "an Ace"],
  ["JC", "a Jack"],
]) {
  test(`crazy-eights: with two players ${name} has no special effect`, async () => {
    const state = await setUp({
      P1: [card, "5C", "4D"],
      P2: ["7C", "KH"],
      discard: ["9C"],
      deck: "rest",
      toMove: "P1",
    });
    const after = accepted(await play(state, "P1", card));
    assert.equal(after.currentPlayer, "P2");
    assert.equal(rules(after).drawPenalty, 0);
  });
}

test("crazy-eights: a player who doesn't say 'last card' before the next player's turn 'must draw two cards'", async () => {
  const state = await setUp({
    P1: ["5C", "6H"],
    P2: ["7C", "KS"],
    discard: ["9C"],
    deck: "rest",
    toMove: "P1",
  });
  const afterPlay = accepted(await play(state, "P1", "5C"));
  assert.equal(rules(afterPlay).lastCardPending, "P1");
  const afterP2 = accepted(await play(afterPlay, "P2", "7C"));
  assert.equal(hand(afterP2, "P1").length, 3);
});
