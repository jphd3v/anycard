import { test } from "node:test";
import assert from "node:assert/strict";
import type { GridCell } from "../shared/schemas.js";
import {
  inSeatGrid,
  outOfSightPiles,
  planMiddle,
  type MiddleItem,
} from "../frontend/src/table/roleTablePlan.js";

/** How the small table lays out its piles, from its shape alone. */

const pile = (id: string, layout: MiddleItem["layout"]): MiddleItem => ({
  id,
  count: 3,
  layout,
  reserved: null,
});
const noGrid = () => undefined;
const grid =
  (cells: Record<string, GridCell>) =>
  (id: string): GridCell | undefined =>
    cells[id];
const ids = (rows: MiddleItem[][]) => rows.map((row) => row.map((p) => p.id));

const capture = pile("capture", "complete");
const table = pile("table", "spread");

test("upright, a capture place stands aside, left of the cards in play", () => {
  const plan = planMiddle([table, capture], true, noGrid);
  assert.deepEqual(
    plan.asideStacks.map((p) => p.id),
    ["capture"]
  );
  assert.deepEqual(ids(plan.rows), [["capture", "table"]]);
});

test("on its side, the capture place is the row's first item, not aside", () => {
  const plan = planMiddle([table, capture], false, noGrid);
  assert.deepEqual(plan.asideStacks, []);
  assert.deepEqual(
    plan.sideStacks.map((p) => p.id),
    ["capture"]
  );
  assert.deepEqual(ids(plan.rows), [["capture", "table"]]);
});

test("on its side, two stacks stand one each side of the cards in play", () => {
  const trick = pile("trick", "horizontal");
  const stock = pile("stock", "complete");
  const trump = pile("trump", "complete");
  const plan = planMiddle([trick, stock, trump], false, noGrid);
  assert.deepEqual(ids(plan.rows), [["stock", "trick", "trump"]]);
  assert.equal(plan.keepRows, false);
});

test("upright, stacks sit above the fanned piles, which grow as cards come", () => {
  const stock = pile("stock", "complete");
  const discard = pile("discard", "complete");
  const trick = pile("trick", "horizontal");
  const melds = pile("melds", "horizontal");
  const plan = planMiddle([trick, stock, melds, discard], true, noGrid);
  assert.deepEqual(ids(plan.rows), [
    ["stock", "discard"],
    ["trick", "melds"],
  ]);
  assert.deepEqual([...plan.rowStarts], [2]);
  assert.deepEqual(
    plan.order.map((p) => p.id),
    ["stock", "discard", "trick", "melds"]
  );
});

test("the layout's grid rows are kept upright, in column order", () => {
  const a = pile("a", "complete");
  const b = pile("b", "complete");
  const c = pile("c", "complete");
  const plan = planMiddle(
    [a, b, c],
    true,
    grid({
      a: { row: 1, col: 1 },
      b: { row: 0, col: 0 },
      c: { row: 1, col: 0 },
    })
  );
  assert.deepEqual(ids(plan.rows), [["b"], ["c", "a"]]);
});

test("a seat's piles keep a two-by-two grid upright only", () => {
  const golf = grid({
    "far-left": { row: 0, col: 0 },
    "far-right": { row: 0, col: 1 },
    "near-left": { row: 1, col: 0 },
    "near-right": { row: 1, col: 1 },
  });
  const four = ["far-left", "far-right", "near-left", "near-right"];
  assert.equal(inSeatGrid(four, true, golf), true);
  assert.equal(inSeatGrid(four, false, golf), false);
  assert.equal(
    inSeatGrid(["far-left", "far-right"], true, golf),
    false,
    "one row lies as well in a row"
  );
  assert.equal(inSeatGrid([...four, "unplaced"], true, golf), false);
});

test("won cards and others' hidden hands are out of sight; some off the table", () => {
  const seat = (seatId: string, over = {}) => ({
    seatId,
    edge: "top" as const,
    cardCount: 5,
    handFaceUp: false,
    pileIds: [],
    wonPileIds: [`${seatId}-won`],
    handPileId: `${seatId}-hand`,
    ...over,
  });
  const arrangement = {
    mine: seat("P1"),
    others: [seat("P2"), seat("P3", { handFaceUp: true })],
    middle: [],
  };
  const { outOfSight, offLayout } = outOfSightPiles(
    arrangement,
    new Set(["P2-hand"])
  );
  assert.deepEqual(outOfSight, ["P1-won", "P2-won", "P2-hand", "P3-won"]);
  assert.deepEqual(offLayout, ["P1-won", "P2-won", "P3-won"]);
});
