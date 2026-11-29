import { test } from "node:test";
import assert from "node:assert/strict";
import type { ActionCell, GameView } from "../shared/schemas.js";
import { steadyPrompt, turnStatus } from "../frontend/src/table/turnStatus.js";

/**
 * The bar under the table: what it says and which actions it offers, in
 * order of precedence, and a prompt that does not flicker while the table
 * animates.
 */

const knock: ActionCell = {
  id: "knock",
  label: "Knock",
  row: 0,
  col: 0,
  enabled: true,
};

const view = (over: Partial<GameView> = {}): GameView => ({
  gameId: "g",
  rulesId: "two-seats",
  gameName: "Two seats",
  stateVersion: 1,
  piles: [],
  currentPlayer: "P1",
  winner: null,
  actions: { rows: 1, cols: 1, cells: [knock] },
  scoreboards: [],
  ...over,
});

const base = {
  view: view(),
  worded: view(),
  viewerSeatId: "P1",
  turnPrompt: "Your turn",
  offline: false,
  openSeats: 0,
  count: null,
  dealing: false,
  roundOver: false,
};

test("on the turn the bar says the turn's prompt and offers the actions", () => {
  const status = turnStatus(base);
  assert.equal(status.phase, "turn");
  assert.equal(status.prompt, "Your turn");
  assert.deepEqual(
    status.actions.map((a) => a.id),
    ["knock"]
  );
  assert.equal(status.waitingForTurn, false);
});

test("someone else's turn shows the bar waiting for them", () => {
  const status = turnStatus({ ...base, view: view({ currentPlayer: "P2" }) });
  assert.equal(status.waitingForTurn, true);
});

test("a count, the deal, open seats and the round's end come before the turn, in that order", () => {
  const all = {
    ...base,
    count: { index: 2, steps: 5 },
    dealing: true,
    openSeats: 1,
    roundOver: true,
  };
  assert.equal(turnStatus(all).phase, "counting");
  assert.equal(turnStatus({ ...all, count: null }).phase, "dealing");
  assert.equal(
    turnStatus({ ...all, count: null, dealing: false }).phase,
    "waiting"
  );
  assert.equal(
    turnStatus({ ...all, count: null, dealing: false, openSeats: 0 }).phase,
    "next-round"
  );
  for (const status of [
    turnStatus(all),
    turnStatus({ ...all, count: null }),
    turnStatus({ ...all, count: null, dealing: false }),
  ]) {
    assert.deepEqual(status.actions, [], "no game actions outside the turn");
    assert.equal(status.waitingForTurn, false);
  }
});

test("away from the connection the bar says so, whatever the phase, and offers nothing", () => {
  const status = turnStatus({ ...base, offline: true, dealing: true });
  assert.equal(status.phase, "dealing");
  assert.notEqual(status.prompt, "Your turn");
  assert.deepEqual(status.actions, []);
  assert.equal(status.waitingForTurn, false);
});

test("the prompt stays while the viewer's own legal moves are hidden for the same state", () => {
  const shown = view({
    legalIntents: [
      { type: "action", gameId: "g", playerId: "P1", action: "knock" },
    ],
  });
  const first = steadyPrompt(shown, "P1", "Your turn: knock or draw", null);
  assert.equal(first.text, "Your turn: knock or draw");

  const animating = view({ legalIntents: [] });
  const held = steadyPrompt(animating, "P1", "Your turn", first.memory);
  assert.equal(held.text, "Your turn: knock or draw");

  const next = view({ stateVersion: 2, legalIntents: [] });
  assert.equal(
    steadyPrompt(next, "P1", "Your turn", held.memory).text,
    "Your turn"
  );
});
