import { test } from "node:test";
import assert from "node:assert/strict";
import { othersHandCards } from "../frontend/src/table/handFaces.js";

const back = (id: number) => ({ id, faceDown: true });
const face = (id: number) => ({
  id,
  faceDown: false,
  rank: "K",
  suit: "hearts",
  label: "K♥",
});

test("another seat's hand with a few known cards is drawn all face down", () => {
  const drawn = othersHandCards([back(1), back(2), face(3)]);
  assert.deepEqual(drawn, [back(1), back(2), back(3)]);
});

test("a hand seen whole, or not at all, is drawn as it is", () => {
  const open = [face(1), face(2)];
  const closed = [back(1), back(2)];
  assert.equal(othersHandCards(open), open);
  assert.equal(othersHandCards(closed), closed);
});
