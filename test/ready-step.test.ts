import { test } from "node:test";
import assert from "node:assert/strict";
import { phrase } from "../shared/phrase.js";
import { pressReady } from "../backend/src/rules/util/ready.js";

const order = ["N", "E", "S", "W"];
const notYourTurn = phrase("Wait for your turn to press Ready.");
const alreadyReady = phrase("You've already pressed Ready.");

const press = (
  seat: string,
  ready: Record<string, boolean> | undefined,
  turn: string | null,
  strictTurn = false
) =>
  pressReady({
    order,
    ready,
    seat,
    turn,
    strictTurn,
    notYourTurn,
    alreadyReady,
  });

test("a press on the seat's turn marks it and names the seat to wait for", () => {
  const result = press("N", undefined, "N");
  assert.ok(result.ok);
  assert.deepEqual(result.ready, { N: true, E: false, S: false, W: false });
  assert.equal(result.waitingFor, "E");
});

test("the next seat to wait for skips those already ready", () => {
  const result = press("E", { N: true, E: false, S: true, W: false }, "E");
  assert.ok(result.ok);
  assert.equal(result.waitingFor, "W");
});

test("the last press says everyone is ready", () => {
  const result = press("W", { N: true, E: true, S: true, W: false }, "W");
  assert.ok(result.ok);
  assert.equal(result.waitingFor, null);
  assert.deepEqual(result.ready, { N: true, E: true, S: true, W: true });
});

test("a seat out of turn is refused with the game's own words", () => {
  const result = press("E", undefined, "N");
  assert.ok(!result.ok);
  assert.equal(result.reason, notYourTurn);
});

test("a seat that has pressed is refused, after the turn is checked", () => {
  const pressed = { N: true, E: false, S: false, W: false };
  const again = press("N", pressed, "N");
  assert.ok(!again.ok);
  assert.equal(again.reason, alreadyReady);
  const outOfTurn = press("N", pressed, "E");
  assert.ok(!outOfTurn.ok);
  assert.equal(outOfTurn.reason, notYourTurn);
});

test("with nobody to move any seat may press, unless the game insists on the turn", () => {
  assert.ok(press("S", undefined, null).ok);
  const strict = press("S", undefined, null, true);
  assert.ok(!strict.ok);
  assert.equal(strict.reason, notYourTurn);
});
