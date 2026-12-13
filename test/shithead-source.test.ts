// Expected values come from Pagat's Shithead page (its basic game, without
// the listed variants), not from the rule module.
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

const REST = {
  "P2-hand": "3d 5d 9d",
  "P2-up": "Jd Qd Kd",
  "P2-down": "Ad 2d 10d",
  "P3-hand": "3h 4h 5h",
  "P3-up": "6h 9h Jh",
  "P3-down": "Qh Kh Ah",
};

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

const DOWN = "6c 6d 6h 6s 7c 7d 7h 7s 8c";

test("deal: three face down, three face up on them, and a three-card hand each; the rest is the stock", async () => {
  const state = await playPhase();
  for (const seat of ["P1", "P2", "P3"]) {
    for (const part of ["down", "up", "hand"]) {
      assert.equal(pile(state, `${seat}-${part}`).length, 3, `${seat}-${part}`);
    }
  }
  assert.equal(pile(state, "deck").length, 52 - 27);
});

test("'The player dealt the first face-up 3 starts', before any 3 in a hand", async () => {
  // Two face-up 3s: the one dealt first starts.
  const two = await firstPlayerOf(
    [DOWN, "3c 8d 3d 8h 8s 9c 9d 9h 9s", "4d Jd Jh Js Qc Qd Qh Qs Kc"]
      .join(" ")
      .split(" ")
  );
  assert.equal(two.owner("3c"), `${two.first}-up`);
  // A 3 in the first hand dealt loses to a face-up 3 dealt last.
  const handFirst = await firstPlayerOf(
    [DOWN, "8d 8h 8s 9c 9d 9h 9s Jc 3c", "3d Jd Jh Js Qc Qd Qh Qs Kc"]
      .join(" ")
      .split(" ")
  );
  assert.equal(handFirst.owner("3c"), `${handFirst.first}-up`);
});

test("'If no 3 is face-up, the first player to call a three in their hand starts'", async () => {
  const deal = await firstPlayerOf(
    [DOWN, "8d 8h 8s 9c 9d 9h 9s Jc Kd", "Jd 3d Jh Js Qc Qd Qh Qs Kc"]
      .join(" ")
      .split(" ")
  );
  assert.equal(deal.owner("3d"), `${deal.first}-hand`);
});

test("ranking 'from high to low: 2, A, K ... 3': an Ace beats a King, not the reverse; an equal rank may be played", async () => {
  const onKing = await table(
    { ...REST, deck: "9s 10s Js", discard: "Kc", "P1-hand": "Ac 4c Qc" },
    "P1"
  );
  await refused(onKing, { from: "hand", cards: "Qc" }, "beat the pile");
  await play(onKing, { from: "hand", cards: "Ac" });
  const onAce = await table(
    { ...REST, deck: "9s 10s Js", discard: "Ac", "P1-hand": "Kc As 4c" },
    "P1"
  );
  await refused(onAce, { from: "hand", cards: "Kc" }, "beat the pile");
  await play(onAce, { from: "hand", cards: "As" });
});

test("'10s: Playable at any time, even on an empty pile'; the pile is removed and the same player plays again", async () => {
  const state = await play(
    await table({ ...REST, deck: "9s Js Qs", "P1-hand": "10c 3c 4c" }, "P1"),
    { from: "hand", cards: "10c" }
  );
  assert.equal(state.currentPlayer, "P1");
  assert.deepEqual(pile(state, "discard"), []);
});

test("'A player who cannot play, or chooses not to, must pick up the whole discard pile'; the player to the left starts a new pile", async () => {
  const state = await table(
    { ...REST, deck: "9s Js Qs", discard: "5c 7c", "P1-hand": "8c 4c Kc" },
    "P1"
  );
  const after = await play(state, { action: "pick-up" });
  assert.deepEqual(pile(after, "discard"), []);
  assert.deepEqual(pile(after, "P1-hand"), ids("8c 4c Kc 5c 7c"));
  assert.equal(after.currentPlayer, "P3");
});

test("face-up cards follow the main play rule, 'a card or a set of equal cards': two equal face-up cards go together", async () => {
  const state = await table(
    {
      ...REST,
      discard: "5c",
      "P1-up": "9c 9s Kc",
      "P1-down": "3c 4c 6c",
    },
    "P1"
  );
  const pair = [...ids("9c 9s")].sort().join();
  assert.ok(
    legalIntentsForPlayer(state, [], "P1").some(
      (intent) =>
        intent.type === "move" &&
        intent.fromPileId === "P1-up" &&
        [...(intent.cardIds ?? [])].sort().join() === pair
    ),
    "the pair of 9s is offered"
  );
  const after = await play(state, { from: "up", cards: "9c 9s" });
  assert.deepEqual(pile(after, "discard"), ids("5c 9c 9s"));
  assert.deepEqual(pile(after, "P1-up"), ids("Kc"));
  assert.equal(after.currentPlayer, "P3");
});
