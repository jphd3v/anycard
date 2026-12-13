import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";
import type { GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

configureGameData(fsGameData);

/**
 * North, past the draw, with two sevens already melded for team A and
 * `handSize` cards in hand: a seven to meld and others that fit no meld.
 */
async function northToMeld(handSize: number): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("pinnacola", "DEAD-END-1"),
    gameId: "pinnacola-dead-end",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "S",
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);
  state.currentPlayer = "N";

  const sevens = Object.values(state.cards)
    .filter((card) => card.rank === "7" && card.suit !== "red")
    .map((card) => card.id);
  const bySuit = new Map<string, number>();
  for (const id of sevens) bySuit.set(state.cards[id].suit, id);
  const [a, b, c] = [...bySuit.values()];
  const others = Object.values(state.cards)
    .filter((card) => !["7", "2", "JOKER"].includes(card.rank))
    .map((card) => card.id)
    .slice(0, handSize - 1);
  const keep = [c, ...others];

  const placed = new Set([a, b, ...keep]);
  const returned: number[] = [];
  for (const pile of Object.values(state.piles)) {
    returned.push(...pile.cardIds.filter((id) => !placed.has(id)));
    pile.cardIds = [];
  }
  state.piles["A-meld-0"].cardIds = [a, b];
  state.piles["N-hand"].cardIds = keep;
  state.piles.deck.cardIds = returned;
  state.rulesState = {
    ...(state.rulesState as Record<string, unknown>),
    turnPlayerId: "N",
    turnPhase: "play-or-discard",
  };
  return state;
}

const meldTheSeven = (state: GameState) =>
  stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId: "N",
    fromPileId: "N-hand",
    toPileId: "A-meld-0",
    cardId: state.piles["N-hand"].cardIds[0],
  });

/**
 * Ending a turn is a discard, and going out is the discard of the last card:
 * a seat may not meld its hand away, or it would have nothing to discard and
 * the game would stop with nobody able to move.
 */
test("a Pinnacola seat may not meld down to an empty hand", async () => {
  const result = await meldTheSeven(await northToMeld(1));
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /Keep at least one card in hand/);
});

/**
 * Closing needs a pinnacola and a poker on the table, so until its team has
 * both a seat keeps two cards: one to discard and one to go on with.
 */
test("a Pinnacola seat whose team can't close yet may not meld down to one card", async () => {
  const result = await meldTheSeven(await northToMeld(2));
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /Keep two cards in hand/);
});

test("a Pinnacola seat that keeps two cards may meld", async () => {
  const result = await meldTheSeven(await northToMeld(3));
  assert.ok(result.valid, JSON.stringify(result));
});

/**
 * A seat that took the discard pile must meld its deepest card, and one given
 * back a joker must meld it again: taking that card back to hand afterwards
 * would let the seat discard it and skip the obligation.
 */
for (const phase of ["must-meld-deepest", "must-reuse-joker"]) {
  test(`a Pinnacola seat may not take back the card it had to meld (${phase})`, async () => {
    const state = await northToMeld(3);
    const seven = state.piles["N-hand"].cardIds[0];
    state.rulesState = {
      ...(state.rulesState as Record<string, unknown>),
      turnPhase: phase,
      mandatoryMeldCardId: seven,
    };
    const melded = await meldTheSeven(state);
    assert.ok(melded.valid, JSON.stringify(melded));
    const after = melded.state;
    const { legalIntentsForPlayer } =
      await import("../backend/src/rule-engine.js");
    assert.ok(
      !legalIntentsForPlayer(after, [], "N").some(
        (intent) =>
          intent.type === "move" &&
          intent.cardId === seven &&
          intent.toPileId === "N-hand"
      ),
      "taking it back is not offered"
    );
    const back = await stepIntent(after, [] as GameEvent[], {
      type: "move",
      gameId: after.gameId,
      playerId: "N",
      fromPileId: "A-meld-0",
      toPileId: "N-hand",
      cardId: seven,
    });
    assert.equal(back.valid, false);
  });
}

/**
 * North, past the draw, with a set of sevens holding a joker in A-meld-0, the
 * seven that replaces it in hand, and a king that fits nothing. With
 * `kingsMelded`, A-meld-1 holds three kings the joker could join.
 */
async function northWithJokerInMeld(kingsMelded: boolean) {
  const state = await northToMeld(1);
  const find = (rank: string, suit: string, skip: number[] = []) =>
    Object.values(state.cards).find(
      (card) =>
        card.rank === rank && card.suit === suit && !skip.includes(card.id)
    )!.id;
  const joker = Object.values(state.cards).find(
    (card) => card.rank === "JOKER"
  )!.id;
  const meld = [find("7", "♥"), find("7", "♠"), joker];
  const kings = [find("K", "♥"), find("K", "♠"), find("K", "♦")];
  const hand = [find("7", "♣"), find("K", "♣"), find("Q", "♦")];
  const placed = new Set([...meld, ...hand, ...(kingsMelded ? kings : [])]);
  const rest: number[] = [];
  for (const pile of Object.values(state.piles)) {
    rest.push(...pile.cardIds.filter((id) => !placed.has(id)));
    pile.cardIds = [];
  }
  state.piles["A-meld-0"].cardIds = meld;
  if (kingsMelded) state.piles["A-meld-1"].cardIds = kings;
  state.piles["N-hand"].cardIds = hand;
  state.piles.deck.cardIds = rest;
  return { state, joker, seven: hand[0] };
}

const playSeven = (state: GameState, seven: number) =>
  stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId: "N",
    fromPileId: "N-hand",
    toPileId: "A-meld-0",
    cardId: seven,
  });

/**
 * A joker swapped out of a meld must be melded again at once. A seat whose
 * hand and other melds give it nowhere to go may not take it: the seven
 * joins the meld beside the joker instead.
 */
test("a Pinnacola joker is swapped out only when it can be melded again", async () => {
  const stuck = await northWithJokerInMeld(false);
  const kept = await playSeven(stuck.state, stuck.seven);
  assert.ok(kept.valid, JSON.stringify(kept));
  assert.ok(
    kept.state.piles["A-meld-0"].cardIds.includes(stuck.joker),
    "the joker stays in its meld"
  );

  const free = await northWithJokerInMeld(true);
  const swapped = await playSeven(free.state, free.seven);
  assert.ok(swapped.valid, JSON.stringify(swapped));
  assert.ok(
    swapped.state.piles["N-hand"].cardIds.includes(free.joker),
    "the joker comes back to hand"
  );
});

/**
 * North, to draw, holding `hand` with the discard pile ending in two sevens:
 * taking the deeper one takes both.
 */
async function northToPickUp(hand: string[]) {
  const state = await northToMeld(1);
  const used: number[] = [];
  const take = (label: string) => {
    const id = Object.values(state.cards).find(
      (card) => `${card.rank}${card.suit}` === label && !used.includes(card.id)
    )!.id;
    used.push(id);
    return id;
  };
  const discard = [take("7♥"), take("7♠")];
  const held = hand.map(take);
  const rest: number[] = [];
  for (const pile of Object.values(state.piles)) {
    rest.push(...pile.cardIds.filter((id) => !used.includes(id)));
    pile.cardIds = [];
  }
  state.piles.discard.cardIds = discard;
  state.piles["N-hand"].cardIds = held;
  state.piles.deck.cardIds = rest;
  state.rulesState = {
    ...(state.rulesState as Record<string, unknown>),
    turnPhase: "must-draw",
  };
  return stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId: "N",
    fromPileId: "discard",
    toPileId: "N-hand",
    cardId: discard[0],
  });
}

/**
 * The deepest card taken from the discard pile must be melded at once, and
 * the turn ends with a discard: a pickup whose only meld uses every card in
 * hand would leave the seat stuck, so it is refused.
 */
test("a Pinnacola seat may not take a discard pile it could only meld whole", async () => {
  const stuck = await northToPickUp(["7♣", "K♣"]);
  assert.equal(stuck.valid, false);
  const free = await northToPickUp(["7♣", "K♣", "Q♦"]);
  assert.ok(free.valid, JSON.stringify(free));
});
