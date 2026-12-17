import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fitGridRows,
  type ZoneDemand,
} from "../frontend/src/table/fitGridRows.js";

const fixed = (row: number, h: number, rowspan = 1): ZoneDemand => ({
  row,
  rowspan,
  need: () => ({ least: h, full: h }),
});
const cards = (row: number, extra: number, rowspan = 1): ZoneDemand => ({
  row,
  rowspan,
  need: (h) => ({ least: h + extra, full: h + extra }),
});

test("rows take the height their zones need, not an even share", () => {
  const fit = fitGridRows({
    rows: 2,
    gap: 0,
    height: 300,
    demands: [fixed(0, 50), cards(1, 40)],
    largest: 240,
    smallest: 20,
  })!;
  assert.equal(fit.cardHeight, 210);
  assert.equal(fit.rowHeights[0] + fit.rowHeights[1], 300);
  assert.ok(fit.rowHeights[1] >= 250);
});

test("a zone over two rows adds only what those rows still lack", () => {
  const fit = fitGridRows({
    rows: 2,
    gap: 10,
    height: 410,
    demands: [cards(0, 0), cards(1, 0), cards(0, 0, 2)],
    largest: 240,
    smallest: 20,
  })!;
  assert.equal(fit.cardHeight, 200);
});

test("spare height goes first to a crowded zone short of its full need", () => {
  const crowded: ZoneDemand = {
    row: 0,
    rowspan: 1,
    need: (h) => ({ least: h, full: 3 * h }),
  };
  const fit = fitGridRows({
    rows: 2,
    gap: 0,
    height: 400,
    demands: [crowded, cards(1, 0)],
    largest: 100,
    smallest: 20,
  })!;
  assert.equal(fit.cardHeight, 100);
  assert.deepEqual(fit.rowHeights, [300, 100]);
});

test("spare height goes to zones that grow, ahead of the rest", () => {
  const fit = fitGridRows({
    rows: 2,
    gap: 0,
    height: 300,
    demands: [cards(0, 0), { ...cards(1, 0), grow: true }],
    largest: 100,
    smallest: 20,
  })!;
  assert.deepEqual(fit.rowHeights, [100, 200]);
});

test("no card size fits: the caller keeps its own rows", () => {
  assert.equal(
    fitGridRows({
      rows: 1,
      gap: 0,
      height: 50,
      demands: [cards(0, 60)],
      largest: 100,
      smallest: 20,
    }),
    null
  );
});
