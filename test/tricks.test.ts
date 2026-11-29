import { test } from "node:test";
import assert from "node:assert/strict";
import type { PilePropertyOverrides } from "../shared/schemas.js";
import {
  clearTrickCaption,
  trickCaption,
} from "../backend/src/rules/util/tricks.js";
import {
  collectTrick,
  plainTrickWinner,
} from "../backend/src/rules/util/tricks.js";

const RANKS = ["7", "8", "9", "10", "J", "Q", "K", "A"];
const value = (rank: string) => RANKS.indexOf(rank);
const play = (player: string, rank: string, suit: string, cardId = 0) => ({
  player,
  rank,
  suit,
  cardId,
});

const held: Record<string, PilePropertyOverrides> = {
  crib: { layout: "horizontal" },
  trick: { caption: "stale", allowReorder: true },
};

test("the highest card of the led suit takes a trick without trumps", () => {
  const winner = plainTrickWinner(
    [play("N", "9", "♠"), play("E", "A", "♥"), play("S", "K", "♠")],
    value,
    null
  );
  assert.equal(winner?.player, "S");
});

test("an off-suit card never wins, however high", () => {
  const winner = plainTrickWinner(
    [play("N", "7", "♠"), play("E", "A", "♥")],
    value,
    null
  );
  assert.equal(winner?.player, "N");
});

test("any trump beats the led suit, and the highest trump wins", () => {
  const winner = plainTrickWinner(
    [
      play("N", "A", "♠"),
      play("E", "8", "♥"),
      play("S", "Q", "♥"),
      play("W", "K", "♠"),
    ],
    value,
    "♥"
  );
  assert.equal(winner?.player, "S");
});

test("a trick with no cards has no winner", () => {
  assert.equal(plainTrickWinner([], value, "♥"), null);
});

test("a caption keeps the other piles' properties", () => {
  const event = trickCaption({ pileProperties: held }, "trick", ["N"], 4);
  assert.equal(event.type, "set-pile-properties");
  if (event.type !== "set-pile-properties") return;
  assert.deepEqual(event.properties.crib, { layout: "horizontal" });
  assert.equal(event.properties.trick?.allowReorder, true);
  assert.notEqual(event.properties.trick?.caption, "stale");
});

test("clearing the caption leaves every other property as it was", () => {
  const event = clearTrickCaption({ pileProperties: held }, "trick");
  assert.equal(event.type, "set-pile-properties");
  if (event.type !== "set-pile-properties") return;
  assert.deepEqual(event.properties, {
    crib: { layout: "horizontal" },
    trick: { allowReorder: true },
  });
});

test("clearing drops a pile whose only property was the caption", () => {
  const event = clearTrickCaption(
    { pileProperties: { trick: { caption: "x" } } },
    "trick"
  );
  assert.equal(event.type, "set-pile-properties");
  if (event.type !== "set-pile-properties") return;
  assert.deepEqual(event.properties, {});
  const none = clearTrickCaption({ pileProperties: undefined }, "trick");
  assert.equal(none.type, "set-pile-properties");
});

test("collecting a trick moves its cards to the winner and clears the caption", () => {
  const events = collectTrick({
    state: { pileProperties: held },
    toPileId: "S-won",
    cardIds: [1, 2, 3, 4],
    captioned: true,
    trickPileId: "trick",
  });
  assert.deepEqual(events[0], {
    type: "move-cards",
    fromPileId: "trick",
    toPileId: "S-won",
    cardIds: [1, 2, 3, 4],
  });
  assert.equal(events[1]?.type, "set-pile-properties");
});

test("a game with no caption under its trick collects it with the move alone", () => {
  const events = collectTrick({
    state: { pileProperties: undefined },
    toPileId: "discard",
    cardIds: [5, 6],
    captioned: false,
    trickPileId: "trick",
  });
  assert.equal(events.length, 1);
  assert.equal(events[0]?.type, "move-cards");
});
