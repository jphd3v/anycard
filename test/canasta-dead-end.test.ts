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
 * West, to draw, with team B's meld of three 7s on the table, a single 7 as
 * the whole discard pile and `handSize` cards of other ranks in hand.
 */
async function westToDraw(handSize: number): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("canasta", "DEAD-END-1"),
    gameId: "dead-end",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "S",
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);
  assert.equal(state.currentPlayer, "W");

  const sevens = Object.values(state.cards)
    .filter((card) => card.rank === "7")
    .map((card) => card.id);
  const plain = state.piles["W-hand"].cardIds
    .map((id) => state.cards[id])
    .filter(
      (card) =>
        !["7", "2", "3", "JOKER"].includes(card.rank) && card.suit !== "joker"
    )
    .map((card) => card.id);
  assert.ok(plain.length >= handSize, "West holds enough plain cards");
  const keep = plain.slice(0, handSize);

  const placed = new Set([...sevens.slice(0, 4), ...keep]);
  const returned: number[] = [];
  for (const pile of Object.values(state.piles)) {
    returned.push(...pile.cardIds.filter((id) => !placed.has(id)));
    pile.cardIds = [];
  }
  state.piles["B-meld-7"].cardIds = sevens.slice(0, 3);
  state.piles.discard.cardIds = [sevens[3]];
  state.piles["W-hand"].cardIds = keep;
  state.piles.deck.cardIds = returned;
  return state;
}

const takeTheSeven = (state: GameState) =>
  stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId: "W",
    fromPileId: "discard",
    toPileId: "B-meld-7",
    cardId: state.piles.discard.cardIds[0],
  });

/**
 * Taking the pile moves its top card onto a meld and the rest into hand. With
 * nothing under the top card, a seat holding one card would keep just that
 * card: without a canasta it could neither meld nor discard it (either goes
 * out), and the game would stop with nobody able to move.
 */
test("a Canasta seat may not take the discard pile down to its last card", async () => {
  const result = await takeTheSeven(await westToDraw(1));
  assert.equal(result.valid, false);
  assert.match(
    english(result.reason),
    /Keep two cards in hand until your team has a canasta/
  );
});

test("a Canasta seat that keeps two cards may take the discard pile", async () => {
  const result = await takeTheSeven(await westToDraw(2));
  assert.ok(result.valid, JSON.stringify(result));
});

/**
 * West, to draw from an empty stock, holding two natural 7s under a single 7
 * on the discard pile, plus a 4, 5 and 6, with no meld for West's side yet.
 * The pair is enough to take a frozen pile but far short of the initial meld
 * minimum, so the take is refused.
 */
async function westFacingEmptyStock(): Promise<GameState> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("canasta", "DEAD-END-2"),
    gameId: "dead-end-stock",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: "S",
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);
  assert.equal(state.currentPlayer, "W");

  const cards = Object.values(state.cards);
  const ofRank = (rank: string) =>
    cards.filter((card) => card.rank === rank).map((card) => card.id);
  const sevens = ofRank("7").slice(0, 3);
  const hand = [
    sevens[0],
    sevens[1],
    ofRank("4")[0],
    ofRank("5")[0],
    ofRank("6")[0],
  ];
  const placed = new Set([...sevens, ...hand]);
  const rest: number[] = [];
  for (const pile of Object.values(state.piles)) {
    rest.push(...pile.cardIds.filter((id) => !placed.has(id)));
    pile.cardIds = [];
  }
  state.piles["W-hand"].cardIds = hand;
  state.piles.discard.cardIds = [sevens[2]];
  state.piles["S-hand"].cardIds = rest;
  return state;
}

test("a Canasta seat facing an empty stock always has a move when it can't take the pile", async () => {
  const state = await westFacingEmptyStock();
  const take = await stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: "W",
    fromPileId: "discard",
    toPileId: "B-meld-7",
    cardId: state.piles.discard.cardIds[0],
  });
  assert.equal(take.valid, false, "the take is short of the initial meld");

  const end = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "W",
    action: "end-hand-empty-stock",
  });
  assert.ok(end.valid, JSON.stringify(end));
});

/**
 * Going out by melding the last card ends the turn like a discard does, so
 * the table must pass the same checks: here a two-card meld beside a canasta.
 */
test("a Canasta seat may not go out leaving a meld of two cards", async () => {
  const state = await westToDraw(0);
  const ofRank = (rank: string) =>
    Object.values(state.cards)
      .filter((card) => card.rank === rank)
      .map((card) => card.id);
  const kings = ofRank("K").slice(0, 7);
  const eights = ofRank("8").slice(0, 2);
  const moved = new Set([...kings, ...eights]);
  for (const pile of Object.values(state.piles)) {
    pile.cardIds = pile.cardIds.filter((id) => !moved.has(id));
  }
  state.piles["B-meld-K"].cardIds = kings;
  state.piles["B-meld-8"].cardIds = eights;
  const rulesState = state.rulesState as {
    turnPhase: string;
    turnStartTeamHadMeld: Record<string, boolean>;
  };
  rulesState.turnPhase = "meld-or-discard";
  rulesState.turnStartTeamHadMeld = { A: false, B: true };

  const result = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "W",
    action: "go-out",
  });
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /at least three cards/);
});

/**
 * West, to draw, for team B with 3500 points and nothing melded (a first
 * meld must reach 120), holding `hand` with a single king as the whole
 * discard pile.
 */
async function westToTakeKingAt3500(hand: string[]): Promise<GameState> {
  const state = await westToDraw(0);
  const used = new Set<number>();
  const take = (rank: string) => {
    const card = Object.values(state.cards).find(
      (c) => c.rank === rank && !used.has(c.id)
    )!;
    used.add(card.id);
    return card.id;
  };
  const king = take("K");
  const held = hand.map(take);
  const rest: number[] = [];
  for (const pile of Object.values(state.piles)) {
    rest.push(...pile.cardIds.filter((id) => !used.has(id)));
    pile.cardIds = [];
  }
  state.piles.discard.cardIds = [king];
  state.piles["W-hand"].cardIds = held;
  state.piles.deck.cardIds = rest;
  state.rulesState = {
    ...(state.rulesState as Record<string, unknown>),
    gameScore: { A: 0, B: 3500 },
  };
  return state;
}

const takeTheKing = (state: GameState) =>
  stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId: "W",
    fromPileId: "discard",
    toPileId: "B-meld-K",
    cardId: state.piles.discard.cardIds[0],
  });

/**
 * A side that has not melded takes the pile only with a first meld it can
 * lay down: points in hand that fit no meld don't count. Otherwise the seat
 * holds the pile, can't reach the minimum and can't discard either.
 */
test("a Canasta first meld from the discard pile counts only cards that can be melded", async () => {
  const loose = ["K", "K", "A", "Q", "J", "10", "9", "8", "7", "6", "5", "4"];
  const refused = await takeTheKing(await westToTakeKingAt3500(loose));
  assert.equal(refused.valid, false);
  assert.match(english(refused.reason), /at least 120 points/);

  const melds = ["K", "K", "A", "A", "A", "Q", "Q", "Q", "J", "J", "J", "4"];
  const taken = await takeTheKing(await westToTakeKingAt3500(melds));
  assert.ok(taken.valid, JSON.stringify(taken));
});
