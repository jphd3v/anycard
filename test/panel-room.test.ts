import { test } from "node:test";
import assert from "node:assert/strict";
import { roomUnderMiddle } from "../frontend/src/table/panelRoom.js";

const box = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});
// Joker on a laptop: the middle zone, its stock and trump, your pod and hand
// below, a side seat beside.
const middle = box(470, 215, 900, 450);
const cards = [box(630, 258, 730, 390), box(750, 258, 850, 390)];
const others = [
  box(630, 472, 730, 510),
  box(577, 517, 788, 680),
  box(135, 365, 325, 405),
];

test("an open panel goes in the band under the middle's cards", () => {
  assert.deepEqual(roomUnderMiddle(middle, cards, others, 700, 60), {
    left: 470,
    top: 390,
    width: 430,
    height: 82,
  });
});

test("a panel too tall for that band, or not measured yet, takes the whole middle", () => {
  const whole = { left: 470, top: 215, width: 430, height: 235 };
  assert.deepEqual(roomUnderMiddle(middle, cards, others, 700, 120), whole);
  assert.deepEqual(roomUnderMiddle(middle, cards, others, 700, 0), whole);
});

test("with nothing below, the band reaches the table's bottom", () => {
  assert.equal(
    roomUnderMiddle(middle, cards, [others[2]], 700, 60).height,
    310
  );
});
