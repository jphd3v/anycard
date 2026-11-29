import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView, SeatView } from "../shared/schemas.js";
import { botTableReadyToDeal } from "../frontend/src/session/botDeal.js";

const seat = (seatId: string, bot: boolean): SeatView => ({
  seatId,
  bot,
});

const view = (seats: SeatView[], hasDealt = false): GameView => ({
  gameId: "g",
  rulesId: "three-seats",
  gameName: "Three seats",
  stateVersion: 1,
  piles: [],
  seats,
  currentPlayer: null,
  winner: null,
  actions: { rows: 0, cols: 0, cells: [] },
  scoreboards: [],
  rulesState: { hasDealt },
});

test("a table of the viewer and bots is ready to deal", () => {
  const seats = [seat("P1", false), seat("P2", true), seat("P3", true)];
  assert.equal(botTableReadyToDeal(view(seats), "P1"), true);
});

test("it waits while a seat is still a person's, and never deals twice", () => {
  const waiting = [seat("P1", false), seat("P2", true), seat("P3", false)];
  assert.equal(botTableReadyToDeal(view(waiting), "P1"), false);
  const bots = [seat("P1", false), seat("P2", true)];
  assert.equal(botTableReadyToDeal(view(bots, true), "P1"), false);
  assert.equal(botTableReadyToDeal(view(bots), null), false);
});

test("only the first deal: a table between rounds waits for its Next round", () => {
  const bots = [seat("P1", false), seat("P2", true)];
  const betweenRounds = view(bots);
  betweenRounds.rulesState = { hasDealt: false, dealNumber: 1 };
  assert.equal(botTableReadyToDeal(betweenRounds, "P1"), false);
});
