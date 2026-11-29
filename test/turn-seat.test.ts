import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameView } from "../shared/schemas.js";
import { turnSeat } from "../frontend/src/table/turnSeat.js";
import { applyViewEventToView } from "../frontend/src/utils/gameViewEvents.js";

const move = (fromPileId: string): ClientIntent => ({
  type: "move",
  gameId: "g",
  playerId: "N",
  fromPileId,
  toPileId: "trick",
  cardId: 1,
});

const view = (legalIntents: ClientIntent[]): GameView => ({
  gameId: "g",
  rulesId: "four-seats",
  gameName: "Four seats",
  stateVersion: 1,
  piles: [
    { id: "N-hand", ownerId: "N", cards: [] },
    { id: "S-hand", ownerId: "S", cards: [] },
    { id: "deck", ownerId: null, cards: [] },
    { id: "trick", ownerId: null, cards: [] },
  ],
  currentPlayer: "N",
  winner: null,
  legalIntents,
  actions: { rows: 0, cols: 0, cells: [] },
  scoreboards: [],
});

test("the seat to play is the current player", () => {
  assert.equal(turnSeat(view([move("N-hand")]), "N"), "N");
  assert.equal(turnSeat(view([]), "N"), "N");
});

test("playing another seat's cards gives that seat the turn", () => {
  assert.equal(turnSeat(view([move("S-hand"), move("S-hand")]), "N"), "S");
});

test("all viewers see the seat whose hand is playing", () => {
  assert.equal(turnSeat({ ...view([]), currentSeatId: "S" }, "E"), "S");
});

test("the playing seat follows turn events during presentation", () => {
  const before = { ...view([]), currentSeatId: "N" };
  const after = { ...before, currentSeatId: "S" };
  const shown = applyViewEventToView(
    before,
    { type: "set-current-player", player: "N" },
    after
  );
  assert.equal(turnSeat(shown, "E"), "S");
});

test("cards from the middle or from two seats leave the turn as it is", () => {
  assert.equal(turnSeat(view([move("deck")]), "N"), "N");
  assert.equal(turnSeat(view([move("S-hand"), move("N-hand")]), "N"), "N");
});

test("nobody's turn shows while the table waits for people to sit down", () => {
  const waiting = {
    ...view([]),
    rulesState: { hasDealt: false },
    seats: [
      { seatId: "N", bot: false, presence: "here" },
      { seatId: "S", bot: false, presence: "open" },
    ],
  } as GameView;
  assert.equal(turnSeat(waiting, "N"), null);
});
