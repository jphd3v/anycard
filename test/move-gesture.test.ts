import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView } from "../shared/schemas.js";
import { mayGoTo, movingCard } from "../frontend/src/table/moveGesture.js";

/**
 * Moving a card by hand: in tap mode the card is the one tapped, otherwise
 * the one dragged; it may go only where the table's legal moves allow.
 */

const chosen = { fromPileId: "hand", cardId: 7 };
const dragged = { pileId: "hand", cardId: 9 };

test("in tap mode the tapped card moves, whatever is being dragged", () => {
  assert.deepEqual(movingCard(true, chosen, dragged), chosen);
  assert.equal(movingCard(true, null, dragged), null);
});

test("otherwise the dragged card moves, and a drag without a card is nothing", () => {
  assert.deepEqual(movingCard(false, chosen, dragged), {
    fromPileId: "hand",
    cardId: 9,
  });
  assert.equal(movingCard(false, chosen, undefined), null);
  assert.equal(movingCard(false, null, { pileId: "hand" }), null);
});

test("a card may go only where a legal move takes it, and only at a table", () => {
  const actor = { view: {} as GameView, seatId: "P1" };
  const asked: unknown[] = [];
  const legalMove = (_actor: unknown, move: { toPileId: string }) => {
    asked.push(move);
    return move.toPileId === "trick" ? ({ type: "move" } as never) : undefined;
  };
  assert.equal(mayGoTo(legalMove, actor, chosen, "trick"), true);
  assert.equal(mayGoTo(legalMove, actor, chosen, "deck"), false);
  assert.deepEqual(asked[0], {
    fromPileId: "hand",
    cardId: 7,
    toPileId: "trick",
  });
  assert.equal(mayGoTo(legalMove, null, chosen, "trick"), false);
  assert.equal(mayGoTo(legalMove, actor, null, "trick"), false);
});
