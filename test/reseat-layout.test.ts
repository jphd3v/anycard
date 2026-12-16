import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameLayout } from "../shared/schemas.js";
import { reseatLayout } from "../frontend/src/table/reseatLayout.js";

/** A 3×3 table with a hand on each edge and a centre pile. */
const layout: GameLayout = {
  rulesId: "test",
  rows: 3,
  cols: 3,
  zones: [
    { id: "north", cell: { row: 0, col: 1 }, piles: ["N-hand"] },
    { id: "west", cell: { row: 1, col: 0 }, piles: ["W-hand"] },
    { id: "centre", cell: { row: 1, col: 1 }, piles: ["table"] },
    { id: "east", cell: { row: 1, col: 2 }, piles: ["E-hand"] },
    { id: "south", cell: { row: 2, col: 1 }, piles: ["S-hand"] },
  ],
  pileStyles: {
    "N-hand": { layout: "horizontal", isHand: true },
    "E-hand": { layout: "vertical", isHand: true },
    "S-hand": { layout: "horizontal", isHand: true },
    "W-hand": { layout: "vertical", isHand: true },
  },
};

const handsOnly = ["N", "E", "S", "W"].map((seat) => ({
  id: `${seat}-hand`,
  ownerId: seat,
  role: "hand" as const,
}));

const zoneOf = (result: GameLayout, pileId: string) =>
  result.zones.find((zone) => zone.piles.includes(pileId))?.id;

test("the seats take their places clockwise from the first seat in the order", () => {
  const placed = reseatLayout(layout, {
    seatOrder: ["N", "W", "E", "S"],
    piles: handsOnly,
  });
  assert.equal(zoneOf(placed, "N-hand"), "north");
  assert.equal(zoneOf(placed, "W-hand"), "east");
  assert.equal(zoneOf(placed, "E-hand"), "south");
  assert.equal(zoneOf(placed, "S-hand"), "west");
  assert.equal(zoneOf(placed, "table"), "centre");
  // A pile drawn in a zone keeps that zone's style.
  assert.equal(placed.pileStyles?.["S-hand"]?.layout, "vertical");
  assert.equal(placed.pileStyles?.["E-hand"]?.layout, "horizontal");
});

test("the layout file's own order leaves the layout as it is", () => {
  assert.equal(
    reseatLayout(layout, {
      seatOrder: ["E", "S", "W", "N"],
      piles: handsOnly,
    }),
    layout
  );
});

test("seats that cannot be swapped pile for pile keep the layout's places", () => {
  assert.equal(
    reseatLayout(layout, {
      seatOrder: ["N", "W", "E", "S"],
      piles: [...handsOnly, { id: "S-won", ownerId: "S", role: "won" }],
    }),
    layout
  );
  assert.equal(
    reseatLayout(layout, {
      seatOrder: ["N", "W", "E", "X"],
      piles: handsOnly,
    }),
    layout
  );
});
