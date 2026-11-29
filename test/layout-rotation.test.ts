import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameLayout, GameView, PileView } from "../shared/schemas.js";
import {
  getRotationAngle,
  rotateLayout,
} from "../frontend/src/utils/layoutRotation.js";

const HALF_TURN = Math.PI;
const QUARTER_TURN = Math.PI / 2;

/** A 3×3 table with a hand on each edge, a centre pile and docked actions. */
function compassLayout(extra: Partial<GameLayout> = {}): GameLayout {
  return {
    rulesId: "test",
    rows: 3,
    cols: 3,
    zones: [
      { id: "north", cell: { row: 0, col: 1 }, piles: ["hand-N"] },
      { id: "west", cell: { row: 1, col: 0 }, piles: ["hand-W"] },
      { id: "center", cell: { row: 1, col: 1 }, piles: ["table"] },
      { id: "east", cell: { row: 1, col: 2 }, piles: ["hand-E"] },
      { id: "south", cell: { row: 2, col: 1 }, piles: ["hand-S"] },
      { id: "widget", cell: { row: 0, col: 2 }, piles: [], widget: "actions" },
    ],
    pileStyles: {
      "hand-N": { isHand: true, layout: "horizontal" },
      "hand-S": { isHand: true, layout: "horizontal" },
      "hand-E": { isHand: true, layout: "vertical" },
      "hand-W": { isHand: true, layout: "vertical" },
    },
    ...extra,
  };
}

function pile(id: string, ownerId?: string): PileView {
  return { id, label: id, ownerId, cards: [] };
}

const view: GameView = {
  gameId: "g1",
  rulesId: "test",
  gameName: "Test",
  stateVersion: 1,
  piles: [
    pile("hand-N", "N"),
    pile("hand-E", "E"),
    pile("hand-S", "S"),
    pile("hand-W", "W"),
    pile("table"),
  ],
  winner: null,
  currentPlayer: "N",
  actions: { rows: 0, cols: 0, cells: [] },
  rulesState: { hasDealt: true },
  scoreboards: [],
};

const cellOf = (layout: GameLayout, zoneId: string) =>
  layout.zones.find((zone) => zone.id === zoneId)?.cell;

test("the seat already at the bottom needs no rotation", () => {
  assert.equal(getRotationAngle(compassLayout(), view, "S"), 0);
});

test("the opposite seat turns the table half way", () => {
  assert.equal(getRotationAngle(compassLayout(), view, "N"), HALF_TURN);
});

test("a side seat turns the table a quarter", () => {
  assert.equal(getRotationAngle(compassLayout(), view, "E"), QUARTER_TURN);
  assert.equal(getRotationAngle(compassLayout(), view, "W"), -QUARTER_TURN);
});

test("an empty seat and autoRotate: false keep the table as drawn", () => {
  assert.equal(getRotationAngle(compassLayout(), view, ""), 0);
  assert.equal(
    getRotationAngle(compassLayout({ autoRotate: false }), view, "N"),
    0
  );
});

test("hands side by side in one row keep the table as drawn", () => {
  const sideBySide = compassLayout({
    zones: [
      { id: "left", cell: { row: 2, col: 0 }, piles: ["hand-N"] },
      { id: "right", cell: { row: 2, col: 2 }, piles: ["hand-S"] },
    ],
  });
  assert.equal(getRotationAngle(sideBySide, view, "N"), 0);
});

test("no rotation returns the same layout", () => {
  const layout = compassLayout();
  assert.equal(rotateLayout(layout, 0), layout);
  assert.equal(rotateLayout(layout, 2 * Math.PI), layout);
});

test("a half turn puts the viewer's hand at the bottom", () => {
  const rotated = rotateLayout(compassLayout(), HALF_TURN);
  assert.deepEqual(cellOf(rotated, "north"), {
    row: 2,
    col: 1,
    rowspan: 1,
    colspan: 1,
  });
  assert.deepEqual(cellOf(rotated, "south")?.row, 0);
  assert.deepEqual(cellOf(rotated, "widget"), {
    row: 2,
    col: 0,
    rowspan: 1,
    colspan: 1,
  });
  assert.equal(rotated.pileStyles?.["hand-N"]?.layout, "horizontal");
});

test("a quarter turn swaps grid dimensions, spans and fanning", () => {
  const layout: GameLayout = {
    rulesId: "test",
    rows: 2,
    cols: 3,
    zones: [
      { id: "top", cell: { row: 0, col: 0, colspan: 3 }, piles: ["hand-N"] },
      { id: "east", cell: { row: 1, col: 2 }, piles: ["hand-E"] },
    ],
    pileStyles: {
      "hand-N": { isHand: true, layout: "horizontal" },
      "hand-E": { layout: "complete" },
    },
  };
  const rotated = rotateLayout(layout, QUARTER_TURN);

  assert.equal(rotated.rows, 3);
  assert.equal(rotated.cols, 2);
  assert.deepEqual(cellOf(rotated, "top"), {
    row: 0,
    col: 1,
    rowspan: 3,
    colspan: 1,
  });
  assert.deepEqual(cellOf(rotated, "east"), {
    row: 2,
    col: 0,
    rowspan: 1,
    colspan: 1,
  });
  assert.equal(rotated.pileStyles?.["hand-N"]?.layout, "vertical");
  assert.equal(rotated.pileStyles?.["hand-E"]?.layout, "complete");
  assert.equal(layout.pileStyles?.["hand-N"]?.layout, "horizontal");
});
