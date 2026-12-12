import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");

configureGameData(fsGameData);

/** A seeded table between deals, with `rulesState` fields overridden. */
function between(rulesState: Record<string, unknown>): GameState {
  const state: GameState = {
    ...loadAndValidateGameConfig("skruuvi", "SKRUUVI-SESSION-1"),
    gameId: "skruuvi-session",
  };
  return {
    ...state,
    rulesState: { ...(state.rulesState as object), ...rulesState },
  };
}

const startDeal = (state: GameState, action = "start-game"): ClientIntent => ({
  type: "action",
  gameId: state.gameId,
  playerId: state.currentPlayer ?? "N",
  action,
});

/** The deal after `dealNumber`: its kind, hand sizes and each seat's side. */
async function nextDeal(dealNumber: number) {
  const state = between({ dealNumber });
  const stepped = await stepIntent(state, [], startDeal(state));
  assert.ok(stepped.valid);
  const rs = stepped.state.rulesState as { mode: string; dealNumber: number };
  const sides = stepped.state.scoreboards
    .find((board) => board.id === "skruuvi-score")!
    .cells.filter((cell) => cell.col === 1 && cell.row > 0)
    .map((cell) => JSON.stringify(cell.text));
  return {
    dealNumber: rs.dealNumber,
    mode: rs.mode,
    hand: stepped.state.piles["N-hand"].cardIds.length,
    kitty: stepped.state.piles.deck.cardIds.length,
    sides,
  };
}

test("Skruuvi: between deals the only choice is to deal the next one", () => {
  const state = between({});
  const actions = legalIntentsForPlayer(state, [], state.currentPlayer ?? "N")
    .filter((intent) => intent.type === "action")
    .map((intent) => (intent as { action: string }).action);
  assert.deepEqual(actions, ["start-game"]);
});

test("Skruuvi: no Bolshevik set can be started", async () => {
  const state = between({});
  const stepped = await stepIntent(
    state,
    [],
    startDeal(state, "start-bolshevik-set")
  );
  assert.equal(stepped.valid, false);
});

test("Skruuvi: each set of 8 deals is four Kitty deals, then four Kotka deals", async () => {
  for (const [after, mode, hand, kitty] of [
    [0, "kitty", 12, 4],
    [3, "kitty", 12, 4],
    [4, "kotka", 13, 0],
    [7, "kotka", 13, 0],
    [8, "kitty", 12, 4],
    [12, "kotka", 13, 0],
    [16, "kitty", 12, 4],
    [23, "kotka", 13, 0],
  ] as const) {
    const deal = await nextDeal(after);
    assert.equal(deal.dealNumber, after + 1);
    assert.equal(deal.mode, mode, `deal ${after + 1}`);
    assert.equal(deal.hand, hand, `deal ${after + 1}`);
    assert.equal(deal.kitty, kitty, `deal ${after + 1}`);
  }
});

test("Skruuvi: partners change after each set of 8 deals, so each player partners every other once", async () => {
  const set1 = await nextDeal(0);
  const set1Last = await nextDeal(7);
  const set2 = await nextDeal(8);
  const set3 = await nextDeal(16);
  assert.deepEqual(set1Last.sides, set1.sides);
  const partnerOfN = (sides: string[]) =>
    ["N", "E", "S", "W"].filter((_, i) => i > 0 && sides[i] === sides[0]);
  assert.deepEqual(partnerOfN(set1.sides), ["S"]);
  assert.deepEqual(partnerOfN(set2.sides), ["E"]);
  assert.deepEqual(partnerOfN(set3.sides), ["W"]);
});
