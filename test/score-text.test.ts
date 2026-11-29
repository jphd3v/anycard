import { test } from "node:test";
import assert from "node:assert/strict";
import type { SeatView } from "../shared/schemas.js";
import { scoreText } from "../frontend/src/table/scoreText.js";

const seats: SeatView[] = [
  { seatId: "P1", name: "Player 1", bot: false },
  { seatId: "P2", name: "Player 2", bot: true },
];

test("a cell that is a seat id names the seat, and the viewer as You", () => {
  assert.equal(scoreText("P2", seats, "P1"), "Player 2");
  assert.equal(scoreText("P1", seats, "P1"), "You");
});

test("any other text is left as it is", () => {
  assert.equal(scoreText("466", seats, "P1"), "466");
  assert.equal(scoreText("P1 + P2", seats, "P1"), "P1 + P2");
});
