import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameLayout, PileView } from "../shared/schemas.js";
import {
  ownHandZone,
  planGridTracks,
} from "../frontend/src/table/compactRails.js";

const pile = (id: string, ownerId: string): PileView => ({
  id,
  ownerId,
  cards: [],
});

/** Hands are the piles named in `hands`, each fanned the way it says. */
const layoutOf = (
  zones: GameLayout["zones"],
  rows = 3,
  cols = 3,
  hands: Record<string, string> = {}
): GameLayout => ({
  rows,
  cols,
  rulesId: "any",
  zones,
  pileStyles: Object.fromEntries(
    Object.entries(hands).map(([id, layout]) => [id, { isHand: true, layout }])
  ),
});

const zone = (
  id: string,
  row: number,
  col: number,
  piles: string[],
  span: { rowspan?: number; colspan?: number } = {}
) => ({ id, piles, cell: { row, col, ...span } });

test("without folded hands every track is level, the viewer's own row larger", () => {
  const layout = layoutOf(
    [zone("top", 0, 1, ["N-hand"]), zone("own", 2, 1, ["S-hand"])],
    3,
    3,
    { "N-hand": "horizontal", "S-hand": "horizontal" }
  );
  const piles = [pile("N-hand", "N"), pile("S-hand", "S")];
  const tracks = planGridTracks({
    layout,
    piles,
    compactPileIds: new Set(),
    ownHand: ownHandZone(layout, piles, "S"),
  });
  assert.deepEqual(tracks.columnWeights, [1, 1, 1]);
  assert.deepEqual(tracks.rowWeights, [1, 1, 1.2]);
  assert.equal(tracks.gridTemplateColumns, "minmax(0, 1fr) ".repeat(3).trim());
  assert.equal(
    tracks.gridTemplateRows,
    "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.2fr)"
  );
});

test("a folded hand fanned down narrows its column, one fanned across its row", () => {
  const layout = layoutOf(
    [
      zone("west", 1, 0, ["W-hand"]),
      zone("north", 0, 1, ["N-hand"]),
      zone("own", 2, 1, ["S-hand"]),
    ],
    3,
    3,
    { "W-hand": "vertical", "N-hand": "horizontal", "S-hand": "horizontal" }
  );
  const piles = [pile("W-hand", "W"), pile("N-hand", "N"), pile("S-hand", "S")];
  const tracks = planGridTracks({
    layout,
    piles,
    compactPileIds: new Set(["W-hand", "N-hand"]),
    ownHand: ownHandZone(layout, piles, "S"),
  });
  assert.deepEqual(tracks.columnWeights, [0.35, 1, 1]);
  assert.deepEqual(tracks.rowWeights, [0.2, 1, 1.2]);
  assert.equal(
    tracks.gridTemplateColumns,
    "minmax(2.2rem, 0.35fr) minmax(0, 1fr) minmax(0, 1fr)"
  );
  assert.equal(
    tracks.gridTemplateRows,
    "minmax(1.5rem, 0.2fr) minmax(0, 1fr) minmax(0, 1.2fr)"
  );
});

test("a zone that shares its tracks or holds several piles makes no rail", () => {
  const layout = layoutOf(
    [
      zone("wide", 0, 0, ["W-hand"], { colspan: 2 }),
      zone("pair", 1, 0, ["E-hand", "other"]),
    ],
    2,
    2,
    { "W-hand": "vertical", "E-hand": "vertical" }
  );
  const tracks = planGridTracks({
    layout,
    piles: [pile("W-hand", "W"), pile("E-hand", "E"), pile("other", "E")],
    compactPileIds: new Set(["W-hand", "E-hand"]),
    ownHand: undefined,
  });
  assert.deepEqual(tracks.columnWeights, [1, 1]);
});

test("the own hand's row stays level when it spans rows or is the only row", () => {
  const piles = [pile("S-hand", "S")];
  const spanning = layoutOf(
    [zone("own", 1, 0, ["S-hand"], { rowspan: 2 })],
    3,
    1,
    { "S-hand": "horizontal" }
  );
  assert.deepEqual(
    planGridTracks({
      layout: spanning,
      piles,
      compactPileIds: new Set(),
      ownHand: ownHandZone(spanning, piles, "S"),
    }).rowWeights,
    [1, 1, 1]
  );
  const single = layoutOf([zone("own", 0, 0, ["S-hand"])], 1, 1, {
    "S-hand": "horizontal",
  });
  assert.deepEqual(
    planGridTracks({
      layout: single,
      piles,
      compactPileIds: new Set(),
      ownHand: ownHandZone(single, piles, "S"),
    }).rowWeights,
    [1]
  );
});

test("the own hand zone is the one holding a hand the viewer owns", () => {
  const layout = layoutOf(
    [zone("a", 0, 0, ["N-hand"]), zone("b", 1, 0, ["S-hand"])],
    2,
    1,
    { "N-hand": "horizontal", "S-hand": "horizontal" }
  );
  const piles = [pile("N-hand", "N"), pile("S-hand", "S")];
  assert.equal(ownHandZone(layout, piles, "S")?.id, "b");
  assert.equal(ownHandZone(layout, piles, null), undefined);
  assert.equal(ownHandZone(null, piles, "S"), undefined);
});
