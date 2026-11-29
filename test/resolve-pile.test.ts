import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameLayout, PileView } from "../shared/schemas.js";
import {
  pileLayoutOf,
  resolvePile,
  sortIdFor,
} from "../frontend/src/table/resolvePile.js";

const hand: PileView = {
  id: "P1-hand",
  ownerId: "P1",
  cards: [
    { id: 1, rank: "K", suit: "♠", faceDown: false },
    { id: 2, rank: "2", suit: "♥", faceDown: false },
    { id: 3, rank: "7", suit: "♠", faceDown: false },
  ],
  allowReorder: true,
};

const layout: GameLayout = {
  rulesId: "test",
  rows: 1,
  cols: 1,
  zones: [],
  pileStyles: {
    "P1-hand": {
      layout: "horizontal",
      isHand: true,
      sort: {
        default: "rank",
        options: [
          { id: "suit", type: "bySuit", suitOrder: ["♠", "♥"] },
          { id: "rank", type: "byRank" },
        ],
      },
    },
    "P2-hand": { layout: "vertical" },
  },
};

test("rules' pile layout beats the layout file, which beats the stacked default", () => {
  const style = layout.pileStyles?.["P1-hand"];
  assert.equal(pileLayoutOf({ layout: "spread" }, style), "spread");
  assert.equal(pileLayoutOf({}, style), "horizontal");
  assert.equal(pileLayoutOf(undefined, undefined), "complete");
  assert.equal(
    pileLayoutOf({ layout: "nonsense" as "spread" }, style),
    "horizontal"
  );
});

test("only the layout file makes a pile a hand, whatever its id", () => {
  const mine = resolvePile(hand, layout, {}, "P1", []);
  const theirs = resolvePile(
    { ...hand, id: "P2-hand", ownerId: "P2" },
    layout,
    {},
    "P1",
    []
  );
  assert.equal(mine.isHand, true);
  assert.equal(mine.isOpponentHand, false);
  assert.equal(theirs.isHand, false);
  assert.equal(theirs.isOpponentHand, false);
});

test("a viewer's sort choice applies while the pile offers it, else the default", () => {
  const style = layout.pileStyles?.["P1-hand"];
  assert.equal(sortIdFor(style, "suit"), "suit");
  assert.equal(sortIdFor(style, "gone"), "rank");
  assert.equal(sortIdFor(layout.pileStyles?.["P2-hand"], "suit"), undefined);

  const bySuit = resolvePile(hand, layout, { "P1-hand": "suit" }, "P1", []);
  assert.equal(bySuit.sortId, "suit");
  assert.deepEqual(
    bySuit.cards.map((card) => card.suit),
    ["♠", "♠", "♥"]
  );
});

test("reordering needs permission and at least two cards", () => {
  assert.equal(resolvePile(hand, layout, {}, "P1", []).allowReorder, true);
  assert.equal(
    resolvePile(
      { ...hand, cards: hand.cards.slice(0, 1) },
      layout,
      {},
      "P1",
      []
    ).allowReorder,
    false
  );
  assert.equal(
    resolvePile({ ...hand, allowReorder: false }, layout, {}, "P1", [])
      .allowReorder,
    false
  );
});

test("opponents keep their default sort even when a saved choice exists", () => {
  const theirs = resolvePile(hand, layout, { "P1-hand": "suit" }, "P2", []);
  const defaultOrder = resolvePile(hand, layout, {}, "P1", []);
  assert.equal(theirs.allowViewerSort, false);
  assert.equal(theirs.sortId, "rank");
  assert.deepEqual(theirs.cards, defaultOrder.cards);
});

test("the rules' caption is kept apart from the pile's name", () => {
  const named: GameLayout = {
    ...layout,
    pileStyles: { middle: { label: "Table" } },
  };
  const played: PileView = {
    id: "middle",
    caption: "W-S-N-",
    cards: [],
  };
  const resolved = resolvePile(played, named, {}, "P1", []);
  assert.equal(resolved.label, "Table");
  assert.equal(resolved.caption, "W-S-N-");
});
