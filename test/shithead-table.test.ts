import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

// Shithead positions from the rules text, set up directly on the table so
// each rule is checked at the point of play where it applies.

const RANKS = [
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
  "A",
];
const SUITS = ["c", "d", "h", "s"];

/** Card id of e.g. "7h" or "10s" in the Shithead deck. */
function id(card: string): number {
  const suit = SUITS.indexOf(card.slice(-1));
  const rank = RANKS.indexOf(card.slice(0, -1));
  assert.ok(suit >= 0 && rank >= 0, card);
  return suit * 13 + rank + 1;
}
const ids = (cards: string) => (cards ? cards.split(" ").map(id) : []);

/** The first play-phase position of a seeded game, reached by legal moves. */
async function playPhase(): Promise<GameState> {
  let state: GameState = {
    ...loadAndValidateGameConfig("shithead", "SHITHEAD-TABLE-1"),
    gameId: "table",
  };
  const events: GameEvent[] = [];
  for (let moves = 0; moves < 10; moves += 1) {
    if ((state.rulesState as { phase?: string }).phase === "play") {
      return structuredClone(state);
    }
    const seat = state.currentPlayer ?? state.players[0].id;
    const [intent] = legalIntentsForPlayer(state, events, seat);
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid);
    events.push(...result.engineEvents);
    state = result.state;
  }
  throw new Error("no play phase reached");
}

/**
 * A play-phase table holding exactly the listed cards (last listed is the
 * top); every other card is out of the game in `burned`.
 */
async function table(
  piles: Record<string, string>,
  current: string,
  turnRankPlayed: string | null = null
): Promise<GameState> {
  const state = await playPhase();
  const placed = new Set<number>();
  for (const pile of Object.values(state.piles)) pile.cardIds = [];
  for (const [pileId, cards] of Object.entries(piles)) {
    state.piles[pileId].cardIds = ids(cards);
    for (const cardId of state.piles[pileId].cardIds) {
      assert.ok(!placed.has(cardId), `card ${cardId} placed twice`);
      placed.add(cardId);
    }
  }
  state.piles.burned.cardIds = Object.keys(state.cards)
    .map(Number)
    .filter((cardId) => !placed.has(cardId));
  state.currentPlayer = current;
  (state.rulesState as { turnRankPlayed: string | null }).turnRankPlayed =
    turnRankPlayed;
  return state;
}

type Move = { from: string; cards: string } | { action: string };

function intentFor(state: GameState, move: Move): ClientIntent {
  const playerId = state.currentPlayer!;
  if ("action" in move) {
    return { type: "action", gameId: state.gameId, playerId, ...move };
  }
  const cardIds = ids(move.cards);
  return {
    type: "move",
    gameId: state.gameId,
    playerId,
    fromPileId: `${playerId}-${move.from}`,
    toPileId: "discard",
    ...(cardIds.length === 1 ? { cardId: cardIds[0] } : { cardIds }),
  };
}

async function play(state: GameState, move: Move): Promise<GameState> {
  const result = await stepIntent(state, [], intentFor(state, move));
  assert.ok(
    result.valid,
    `${JSON.stringify(move)}: ${JSON.stringify(!result.valid && result.reason)}`
  );
  return result.state;
}

async function refused(state: GameState, move: Move, reason: string) {
  const result = await stepIntent(state, [], intentFor(state, move));
  assert.equal(result.valid, false, JSON.stringify(move));
  const said = JSON.stringify(result.reason);
  assert.ok(said.includes(reason), `${said} names ${reason}`);
}

const pile = (state: GameState, pileId: string) => state.piles[pileId].cardIds;
const turnRank = (state: GameState) =>
  (state.rulesState as { turnRankPlayed: string | null }).turnRankPlayed;
const offers = (state: GameState) =>
  legalIntentsForPlayer(state, [], state.currentPlayer!);

const REST = {
  "P2-hand": "3d 5d 9d",
  "P2-up": "Jd Qd Kd",
  "P2-down": "Ad 2d 10d",
  "P3-hand": "3h 4h 5h",
  "P3-up": "6h 9h Jh",
  "P3-down": "Qh Kh Ah",
};

test("face-up cards stay out of play while the stock has cards, even when the hand empties mid-turn", async () => {
  const start = await table(
    {
      ...REST,
      deck: "2s 3s 4s 5s",
      discard: "5c",
      "P1-hand": "7c 7d 7h",
      "P1-up": "7s 9c Kc",
      "P1-down": "3c 4c 6c",
    },
    "P1"
  );

  // One at a time: after the last hand 7 the turn ends and P1 draws three.
  let state = await play(start, { from: "hand", cards: "7c" });
  state = await play(state, { from: "hand", cards: "7d" });
  assert.equal(state.currentPlayer, "P1");
  state = await play(state, { from: "hand", cards: "7h" });
  assert.equal(state.currentPlayer, "P3");
  assert.equal(turnRank(state), null);
  assert.deepEqual(pile(state, "P1-hand"), ids("5s 4s 3s"));
  assert.deepEqual(pile(state, "P1-up"), ids("7s 9c Kc"));
  assert.deepEqual(pile(state, "deck"), ids("2s"));

  // All three in one play: the same.
  state = await play(start, { from: "hand", cards: "7c 7d 7h" });
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "P1-hand"), ids("5s 4s 3s"));
  assert.deepEqual(pile(state, "P1-up"), ids("7s 9c Kc"));
});

test("a face-up card is refused while the stock has cards", async () => {
  const state = await table(
    {
      ...REST,
      deck: "2s 3s 4s",
      discard: "5c 7c 7d 7h",
      "P1-up": "7s 9c Kc",
      "P1-down": "3c 4c 6c",
    },
    "P1",
    "7"
  );
  await refused(state, { from: "up", cards: "7s" }, "stock");
  assert.ok(
    offers(state).every(
      (intent) => intent.type !== "move" || intent.fromPileId !== "P1-up"
    )
  );
});

test("with the stock and hand empty, face-up cards are played; an unplayable one takes the pile with it", async () => {
  const start = await table(
    {
      ...REST,
      discard: "5c 8c",
      "P1-up": "9c Kc 4c",
      "P1-down": "3c 6c 7c",
    },
    "P1"
  );
  assert.deepEqual(
    offers(start)
      .filter((intent) => intent.type === "move")
      .map((intent) => intent.type === "move" && intent.fromPileId),
    ["P1-up", "P1-up", "P1-up"]
  );

  let state = await play(start, { from: "up", cards: "9c" });
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "discard"), ids("5c 8c 9c"));
  assert.deepEqual(pile(state, "P1-hand"), []);

  state = await play(start, { from: "up", cards: "4c" });
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "discard"), []);
  assert.deepEqual(pile(state, "P1-hand"), ids("5c 8c 4c"));
  assert.deepEqual(pile(state, "P1-up"), ids("9c Kc"));
});

test("two unplayable face-up cards cannot be turned over together", async () => {
  const state = await table(
    {
      ...REST,
      discard: "Ac",
      "P1-up": "4c 4d Kc",
      "P1-down": "3c 6c 7c",
    },
    "P1"
  );
  await refused(state, { from: "up", cards: "4c 4d" }, "single face-up");
});

test("a turn begun with hand cards never goes on to face-up cards, even with the stock empty", async () => {
  const start = await table(
    {
      ...REST,
      discard: "5c",
      "P1-hand": "7c 7d",
      "P1-up": "7s 9c Kc",
      "P1-down": "3c 4c 6c",
    },
    "P1"
  );
  let state = await play(start, { from: "hand", cards: "7c" });
  assert.equal(state.currentPlayer, "P1");
  await refused(state, { from: "up", cards: "7s" }, "hand");
  state = await play(state, { from: "hand", cards: "7d" });
  assert.equal(state.currentPlayer, "P3");
  assert.equal(turnRank(state), null);
  assert.deepEqual(pile(state, "P1-up"), ids("7s 9c Kc"));

  state = await play(start, { from: "hand", cards: "7c 7d" });
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "discard"), ids("5c 7c 7d"));
});

test("a 10 that clears the pile with the last hand card gives a new turn, which may start from face-up cards", async () => {
  const start = await table(
    {
      ...REST,
      discard: "5c",
      "P1-hand": "10c",
      "P1-up": "7s 9c Kc",
      "P1-down": "3c 4c 6c",
    },
    "P1"
  );
  let state = await play(start, { from: "hand", cards: "10c" });
  assert.equal(state.currentPlayer, "P1");
  state = await play(state, { from: "up", cards: "7s" });
  assert.deepEqual(pile(state, "discard"), ids("7s"));
});

test("at the face-up stage a player may pick up the pile with a face-up card even when it could be played", async () => {
  const start = await table(
    {
      ...REST,
      discard: "5c 8c",
      "P1-up": "9c Kc 4c",
      "P1-down": "3c 6c 7c",
    },
    "P1"
  );
  assert.deepEqual(
    offers(start)
      .filter(
        (intent) =>
          intent.type === "action" && intent.action.startsWith("pick-up")
      )
      .map((intent) => intent.type === "action" && intent.action),
    ["pick-up:9", "pick-up:K", "pick-up:4"]
  );
  const state = await play(start, { action: "pick-up:K" });
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "discard"), []);
  assert.deepEqual(pile(state, "P1-hand"), ids("5c 8c Kc"));
  assert.deepEqual(pile(state, "P1-up"), ids("9c 4c"));
});

test("picking up with a face-up card needs the face-up stage and a pile to pick up", async () => {
  const withHand = await table(
    {
      ...REST,
      discard: "5c",
      "P1-hand": "6d",
      "P1-up": "9c Kc 4c",
      "P1-down": "3c 6c 7c",
    },
    "P1"
  );
  await refused(withHand, { action: "pick-up:K" }, "face-up");
  const emptyPile = await table(
    { ...REST, "P1-up": "9c Kc 4c", "P1-down": "3c 6c 7c" },
    "P1"
  );
  await refused(emptyPile, { action: "pick-up:K" }, "empty");
});

test("face-down cards wait until the hand and face-up cards are gone", async () => {
  const withUp = await table(
    { ...REST, discard: "5c", "P1-up": "9c", "P1-down": "3c 4c 6c" },
    "P1"
  );
  await refused(withUp, { action: "flip-down" }, "finish your hand");
  const withHand = await table(
    { ...REST, discard: "5c", "P1-hand": "9c", "P1-down": "3c 4c 6c" },
    "P1"
  );
  await refused(withHand, { action: "flip-down" }, "finish your hand");
  assert.ok(
    offers(withHand).every(
      (intent) => intent.type !== "action" || intent.action !== "flip-down"
    )
  );
});

test("a flipped face-down card that can be played stays on the pile", async () => {
  const state = await play(
    await table({ ...REST, discard: "5c 8c", "P1-down": "3c 4c Qc" }, "P1"),
    { action: "flip-down" }
  );
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "discard"), ids("5c 8c Qc"));
  assert.deepEqual(pile(state, "P1-down"), ids("3c 4c"));
  assert.deepEqual(pile(state, "P1-hand"), []);
});

test("a flipped face-down card that cannot be played goes into the hand with the whole pile", async () => {
  const state = await play(
    await table({ ...REST, discard: "8c 9c", "P1-down": "3c Qc 4c" }, "P1"),
    { action: "flip-down" }
  );
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "discard"), []);
  assert.deepEqual(pile(state, "P1-hand"), ids("8c 9c 4c"));
  assert.deepEqual(pile(state, "P1-down"), ids("3c Qc"));
});

test("with the stock empty, nothing is drawn after a play", async () => {
  const state = await play(
    await table(
      {
        ...REST,
        discard: "4c",
        "P1-hand": "5c 9c",
        "P1-up": "Kc",
        "P1-down": "3c",
      },
      "P1"
    ),
    { from: "hand", cards: "5c" }
  );
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "P1-hand"), ids("9c"));
  assert.deepEqual(pile(state, "deck"), []);
});

test("a player who gets rid of every card drops out and is skipped", async () => {
  let state = await table(
    {
      deck: "",
      discard: "4c",
      "P1-hand": "5c",
      "P2-hand": "6d 9d",
      "P2-down": "Qd",
      "P3-hand": "7h Kh",
      "P3-down": "Qh",
    },
    "P1"
  );
  state = await play(state, { from: "hand", cards: "5c" });
  assert.equal(state.winner, null);
  assert.equal(state.currentPlayer, "P3");
  state = await play(state, { from: "hand", cards: "7h" });
  assert.equal(state.currentPlayer, "P2");
  state = await play(state, { from: "hand", cards: "9d" });
  assert.equal(state.currentPlayer, "P3", "P1 is out and is passed over");
});

test("the match ends when one player is left holding cards, and that player loses", async () => {
  const state = await play(
    await table(
      {
        deck: "",
        discard: "4c",
        "P1-down": "5c",
        "P3-hand": "7h",
        "P3-down": "Qh",
      },
      "P1"
    ),
    { action: "flip-down" }
  );
  assert.equal(state.winner, "P3");
  assert.deepEqual(state.outcome, { kind: "lost", losers: ["P3"] });
  assert.equal(state.currentPlayer, null);
  assert.equal((state.rulesState as { phase: string }).phase, "game-over");
  assert.deepEqual(offers({ ...state, currentPlayer: "P3" }), []);
});

test("a 2 goes on any card and any card goes on a 2", async () => {
  const start = await table(
    {
      ...REST,
      deck: "9s 10s Js",
      discard: "Ac",
      "P1-hand": "2c 3c Qc",
      "P1-down": "4c 5c 6c",
    },
    "P1"
  );
  await refused(start, { from: "hand", cards: "3c" }, "beat the pile");
  let state = await play(start, { from: "hand", cards: "2c" });
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "discard"), ids("Ac 2c"));
  state = await play(state, { from: "hand", cards: "3h" });
  assert.deepEqual(pile(state, "discard"), ids("Ac 2c 3h"));
});

test("a 10 goes on any card, clears the pile and the same player goes again", async () => {
  const state = await play(
    await table(
      {
        ...REST,
        deck: "9s Js Qs",
        discard: "Ac",
        "P1-hand": "10c 3c",
        "P1-down": "4c 5c 6c",
      },
      "P1"
    ),
    { from: "hand", cards: "10c" }
  );
  assert.equal(state.currentPlayer, "P1");
  assert.deepEqual(pile(state, "discard"), []);
  assert.ok(pile(state, "burned").includes(id("10c")));
  assert.deepEqual(pile(state, "P1-hand"), ids("3c Qs Js"));
});

test("four of a kind on top clears the pile, even played by different players", async () => {
  const state = await play(
    await table(
      {
        ...REST,
        deck: "9s Js Qs",
        discard: "5c 8c 8d 8h",
        "P1-hand": "8s 3c",
        "P1-down": "4c 6c 7c",
      },
      "P1"
    ),
    { from: "hand", cards: "8s" }
  );
  assert.equal(state.currentPlayer, "P1");
  assert.equal(turnRank(state), null);
  assert.deepEqual(pile(state, "discard"), []);
  for (const card of ["5c", "8c", "8d", "8h", "8s"]) {
    assert.ok(pile(state, "burned").includes(id(card)), card);
  }
  assert.deepEqual(pile(state, "P1-hand"), ids("3c Qs Js"));
});

test("four of a kind played at once clears the pile", async () => {
  const state = await play(
    await table(
      {
        ...REST,
        deck: "9s Js Qs",
        discard: "5c",
        "P1-hand": "8c 8d 8h 8s",
        "P1-down": "4c 6c 7c",
      },
      "P1"
    ),
    { from: "hand", cards: "8c 8d 8h 8s" }
  );
  assert.equal(state.currentPlayer, "P1");
  assert.deepEqual(pile(state, "discard"), []);
  assert.deepEqual(pile(state, "P1-hand"), ids("Qs Js 9s"));
});

test("several cards of one rank are played together; mixed ranks are refused", async () => {
  const start = await table(
    {
      ...REST,
      deck: "9s Js Qs",
      discard: "5c",
      "P1-hand": "6c 6d Kc",
      "P1-down": "4c 7c 8c",
    },
    "P1"
  );
  await refused(start, { from: "hand", cards: "6c Kc" }, "same rank");
  const state = await play(start, { from: "hand", cards: "6c 6d" });
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "discard"), ids("5c 6c 6d"));
  assert.deepEqual(pile(state, "P1-hand"), ids("Kc Qs Js"));
});

test("a played rank must be equal to or higher than the top card", async () => {
  const start = await table(
    {
      ...REST,
      deck: "9s Js Qs",
      discard: "8c",
      "P1-hand": "7c 8d Kc",
      "P1-down": "4c 5c 6c",
    },
    "P1"
  );
  await refused(start, { from: "hand", cards: "7c" }, "beat the pile");
  const state = await play(start, { from: "hand", cards: "8d" });
  assert.deepEqual(pile(state, "discard"), ids("8c 8d"));
});

test("picking up takes the whole pile into the hand, ends the turn, and the next player starts a new pile", async () => {
  const start = await table(
    {
      ...REST,
      deck: "9s Js Qs",
      discard: "9c Jc",
      "P1-hand": "4c Kc 5c",
      "P1-down": "3c 6c 7c",
    },
    "P1"
  );
  // The rules text does not forbid picking up while a play (the K) is legal.
  assert.ok(
    offers(start).some(
      (intent) => intent.type === "action" && intent.action === "pick-up"
    )
  );
  let state = await play(start, { action: "pick-up" });
  assert.equal(state.currentPlayer, "P3");
  assert.deepEqual(pile(state, "P1-hand"), ids("4c Kc 5c 9c Jc"));
  assert.deepEqual(pile(state, "discard"), []);
  assert.deepEqual(pile(state, "deck"), ids("9s Js Qs"));
  state = await play(state, { from: "hand", cards: "3h" });
  assert.deepEqual(pile(state, "discard"), ids("3h"));
});

/**
 * Starts a game whose deal hands out `dealt` (27 cards, in dealing order:
 * nine face down, nine face up, nine in hand) and returns who plays first and
 * where each dealt card went.
 */
async function firstPlayerOf(dealt: string[]) {
  const state: GameState = {
    ...loadAndValidateGameConfig("shithead", "SHITHEAD-TABLE-1"),
    gameId: "table",
  };
  const dealtIds = dealt.map(id);
  const rest = state.piles.deck.cardIds.filter(
    (cardId) => !dealtIds.includes(cardId)
  );
  // Cards are dealt from the end of the deck.
  state.piles.deck.cardIds = [...rest, ...[...dealtIds].reverse()];
  const result = await stepIntent(state, [], {
    type: "action",
    gameId: "table",
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(result.valid);
  const owner = (card: string) =>
    Object.entries(result.state.piles).find(([, p]) =>
      p.cardIds.includes(id(card))
    )![0];
  const first = (result.state.rulesState as { firstPlayerId: string })
    .firstPlayerId;
  return { first, owner };
}

test("with no 3 dealt, a face-up 4 starts before a 4 in a hand, and a 4 in a hand before a face-up 5", async () => {
  const down = "6c 6d 6h 6s 7c 7d 7h 7s 8c";
  // The 4 face up goes to the last seat; the 4 in hand to the first seat.
  let deal = await firstPlayerOf(
    [down, "8d 8h 8s 9c 9d 9h 9s Jc 4c", "4d Jd Jh Js Qc Qd Qh Qs Kc"]
      .join(" ")
      .split(" ")
  );
  assert.equal(deal.owner("4c"), `${deal.first}-up`);
  assert.notEqual(deal.owner("4d"), `${deal.first}-hand`);

  deal = await firstPlayerOf(
    [down, "5c 8d 8h 8s 9c 9d 9h 9s Jc", "Kd Jd Jh Js Qc Qd Qh Qs 4d"]
      .join(" ")
      .split(" ")
  );
  assert.equal(deal.owner("4d"), `${deal.first}-hand`);
  assert.notEqual(deal.owner("5c"), `${deal.first}-up`);
});
