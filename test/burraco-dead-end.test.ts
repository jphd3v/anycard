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

const isPlain = (card: { rank: string; suit: string }) =>
  !["9", "K", "2", "JOKER"].includes(card.rank) && card.suit !== "joker";

/**
 * The seat to move, its pozzetto taken, about to meld three 9s from a hand
 * of the 9s and `others` plain cards; with `burraco`, seven kings lie on
 * its first meld.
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
  state.piles[`${seat}-meld-1`].cardIds = meld;
  state.piles.deck.cardIds = returned;
  const rulesState = state.rulesState as {
    turnPhase: string;
    hasTakenPozzetto: Record<string, boolean>;
  };
  rulesState.turnPhase = "meld-or-discard";
  rulesState.hasTakenPozzetto = {
    ...rulesState.hasTakenPozzetto,
    [seat]: true,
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
    toPileId: `${seat}-meld-2`,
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
    [seat]: false,
  };
  rulesState.discardTakenAtTurnStart = true;
  rulesState.discardTakeWasSingle = true;
  rulesState.topDiscardTakenCardId = state.piles[`${seat}-hand`].cardIds[3];
  const result = await meldNines(position);
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /took from the discard pile/);
});
