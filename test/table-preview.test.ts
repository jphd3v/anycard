import { test } from "node:test";
import assert from "node:assert/strict";
import { tablePreviewOf } from "../frontend/src/table/tablePreview.js";
import type { PileView } from "../shared/schemas.js";

const card = (id: number, rank?: string, suit?: string) => ({
  id,
  rank,
  suit,
  faceDown: rank === undefined,
});

const view: { piles: PileView[]; seats: { seatId: string }[] } = {
  seats: [{ seatId: "P1" }, { seatId: "P2" }, { seatId: "P3" }],
  piles: [
    {
      id: "P1-hand",
      ownerId: "P1",
      role: "hand",
      cards: Array.from({ length: 10 }, (_, i) => card(i, "A", "S")),
    },
    {
      id: "P2-hand",
      ownerId: "P2",
      role: "hand",
      cards: [card(20), card(21)],
    },
    { id: "P3-hand", ownerId: "P3", role: "hand", cards: [card(30)] },
    { id: "stock", ownerId: null, role: "stock", cards: [card(40)] },
    {
      id: "discard",
      ownerId: null,
      role: "discard",
      cards: [card(50, "2", "H"), card(51, "K", "D")],
    },
    { id: "empty", ownerId: null, role: "play", cards: [] },
  ],
};

test("the preview keeps a few of the viewer's cards and counts the others'", () => {
  const preview = tablePreviewOf(view, "P2");
  assert.deepEqual(preview.mine, [null, null]);
  assert.equal(preview.mineCount, 2);
  assert.deepEqual(preview.others, [1, 10], "playing order after the viewer");
});

test("the preview shows the viewer's hand faces, capped, and the middle's top cards", () => {
  const preview = tablePreviewOf(view, "P1");
  assert.equal(preview.mine.length, 8);
  assert.deepEqual(preview.mine[0], ["A", "S"]);
  assert.equal(preview.mineCount, 10);
  assert.deepEqual(preview.middle, [null, ["K", "D"]]);
});
