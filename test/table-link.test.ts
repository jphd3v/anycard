import assert from "node:assert/strict";
import { test } from "node:test";
import { createTableLink } from "../frontend/src/presenter/tableLink.js";

const facts = (offLayout: string[], outOfSight: string[]) => ({
  drawnOffLayoutPileIds: new Set(offLayout),
  outOfSightPileIds: new Set(outOfSight),
});

test("the presenter hears nothing until a table reports", () => {
  const link = createTableLink();
  assert.equal(link.facts().drawnOffLayoutPileIds.size, 0);
  assert.equal(link.facts().outOfSightPileIds.size, 0);
});

test("the last report is what the presenter reads", () => {
  const link = createTableLink();
  link.report(facts(["N-won"], ["S-hand"]));
  const second = facts(["E-won"], []);
  link.report(second);
  assert.equal(link.facts(), second);
});

test("withdrawing a report leaves nothing behind", () => {
  const link = createTableLink();
  const withdraw = link.report(facts(["N-won"], ["S-hand"]));
  withdraw();
  assert.equal(link.facts().drawnOffLayoutPileIds.size, 0);
  assert.equal(link.facts().outOfSightPileIds.size, 0);
});

test("a table that is replaced cannot withdraw its successor's report", () => {
  const link = createTableLink();
  const withdrawOld = link.report(facts(["N-won"], []));
  const next = facts(["E-won"], ["W-hand"]);
  link.report(next);
  withdrawOld();
  assert.equal(link.facts(), next);
});
