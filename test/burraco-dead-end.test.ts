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

const teamOf = (seat: string) => (seat === "S" || seat === "N" ? "A" : "B");

const isPlain = (card: { rank: string; suit: string }) =>
  !["9", "K", "2", "JOKER"].includes(card.rank) && card.suit !== "joker";

/**
 * The seat to move, its team's pozzetto taken, about to meld three 9s from a hand
 * of the 9s and `others` plain cards; with `burraco`, seven kings lie on
 * its team's first meld.
 */
async function aboutToMeldNines(
  others: number,
  burraco: boolean
): Promise<{ state: GameState; seat: string; nines: number[] }> {
  const fresh: GameState = {
    ...loadAndValidateGameConfig("burraco", "DEAD-END-1"),
    gameId: "dead-end",
  };
  const started = await stepIntent(fresh, [], {
    type: "action",
    gameId: fresh.gameId,
    playerId: fresh.players[0].id,
    action: "start-game",
  });
  assert.ok(started.valid, "the deal starts");
  const state = structuredClone(started.state);
  const seat = state.currentPlayer!;

  const all = Object.values(state.cards);
  const nines = all.filter((c) => c.rank === "9").map((c) => c.id);
  const kings = all.filter((c) => c.rank === "K").map((c) => c.id);
  const plain = all.filter(isPlain).map((c) => c.id);
  const hand = [...nines.slice(0, 3), ...plain.slice(0, others)];
  const meld = burraco ? kings.slice(0, 7) : [];

  const placed = new Set([...hand, ...meld]);
  const returned: number[] = [];
  for (const pile of Object.values(state.piles)) {
    returned.push(...pile.cardIds.filter((id) => !placed.has(id)));
    pile.cardIds = [];
  }
  state.piles[`${seat}-hand`].cardIds = hand;
  state.piles[`${teamOf(seat)}-meld-1`].cardIds = meld;
  state.piles.deck.cardIds = returned;
  const rulesState = state.rulesState as {
    turnPhase: string;
    hasTakenPozzetto: Record<string, boolean>;
  };
  rulesState.turnPhase = "meld-or-discard";
  rulesState.hasTakenPozzetto = {
    ...rulesState.hasTakenPozzetto,
    [teamOf(seat)]: true,
  };
  return { state, seat, nines: nines.slice(0, 3) };
}

const meldNines = ({
  state,
  seat,
  nines,
}: Awaited<ReturnType<typeof aboutToMeldNines>>) =>
  stepIntent(state, [] as GameEvent[], {
    type: "move",
    gameId: state.gameId,
    playerId: seat,
    fromPileId: `${seat}-hand`,
    toPileId: `${teamOf(seat)}-meld-2`,
    cardIds: nines,
  });

/**
 * Closing needs a burraco and a last card to discard. A seat whose pozzetto
 * is taken and that melds down to one card without a burraco could neither
 * meld nor discard that card, and the game would stop with nobody able to
 * move.
 */
test("a Burraco seat without a burraco may not meld down to its last card", async () => {
  const result = await meldNines(await aboutToMeldNines(1, false));
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /Keep two cards in hand/);
});

test("a Burraco seat without a burraco may meld while keeping two cards", async () => {
  const result = await meldNines(await aboutToMeldNines(2, false));
  assert.ok(result.valid, JSON.stringify(result));
});

test("a Burraco seat with a burraco may keep one card to close with", async () => {
  const result = await meldNines(await aboutToMeldNines(1, true));
  assert.ok(result.valid, JSON.stringify(result));
});

/**
 * A single card taken from the discard pile may not be discarded again that
 * turn, so it can't be the seat's only card either.
 */
test("a Burraco seat may not meld down to the single card it took from the discard pile", async () => {
  const position = await aboutToMeldNines(1, false);
  const { state, seat } = position;
  const rulesState = state.rulesState as {
    hasTakenPozzetto: Record<string, boolean>;
    discardTakenAtTurnStart: boolean;
    discardTakeWasSingle: boolean;
    topDiscardTakenCardId: number | null;
  };
  rulesState.hasTakenPozzetto = {
    ...rulesState.hasTakenPozzetto,
    [teamOf(seat)]: false,
  };
  rulesState.discardTakenAtTurnStart = true;
  rulesState.discardTakeWasSingle = true;
  rulesState.topDiscardTakenCardId = state.piles[`${seat}-hand`].cardIds[3];
  const result = await meldNines(position);
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /took from the discard pile/);
});

/**
 * Drawing the third-last card ends the hand at that seat's discard, also
 * when the discard empties a hand whose pozzetto is still to come: the deck
 * no longer reaches three cards, so nothing else would end the hand.
 */
test("a Burraco discard after the third-last card ends the hand even when it empties the hand", async () => {
  const { state, seat } = await aboutToMeldNines(0, false);
  const [last] = state.piles[`${seat}-hand`].cardIds;
  const rest = state.piles[`${seat}-hand`].cardIds.slice(1);
  state.piles[`${seat}-hand`].cardIds = [last];
  state.piles.deck.cardIds.push(...rest);
  const spare = state.piles.deck.cardIds.splice(2);
  state.piles["pozzetto-1"].cardIds = spare.splice(0, 11);
  state.piles["pozzetto-2"].cardIds = spare.splice(0, 11);
  state.piles["discard"].cardIds.push(...spare);
  const rulesState = state.rulesState as {
    hasTakenPozzetto: Record<string, boolean>;
    terminalAfterDiscard: boolean;
    dealNumber: number;
  };
  rulesState.hasTakenPozzetto = {
    ...rulesState.hasTakenPozzetto,
    [teamOf(seat)]: false,
  };
  rulesState.terminalAfterDiscard = true;
  const result = await stepIntent(state, [], {
    type: "move",
    gameId: state.gameId,
    playerId: seat,
    fromPileId: `${seat}-hand`,
    toPileId: "discard",
    cardId: last,
  });
  assert.ok(result.valid, JSON.stringify(result));
  const after = result.state.rulesState as {
    hasDealt: boolean;
    dealNumber: number;
  };
  assert.equal(after.hasDealt, false, "the hand is over");
  assert.equal(after.dealNumber, rulesState.dealNumber + 1);
});
