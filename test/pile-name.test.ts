import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameLayout, PileView } from "../shared/schemas.js";
import { pileName } from "../frontend/src/table/pileName.js";

const seats = [
  { seatId: "N", name: "Anna" },
  { seatId: "E", name: "Ben" },
  { seatId: "S", name: "Cleo" },
  { seatId: "W", name: "Dan" },
];
const layout: GameLayout = {
  rulesId: "four-seats",
  rows: 1,
  cols: 1,
  zones: [],
  pileStyles: { "clubs-table": { label: "Clubs" } },
};
const pile = (over: Partial<PileView>): PileView => ({
  id: "x-pile",
  ownerId: null,
  cards: [],
  ...over,
});
const name = (over: Partial<PileView>, viewer = "S") =>
  pileName(pile(over), { layout, seats, viewerSeatId: viewer });

test("the rules' name beats the layout's, which beats a name from the role", () => {
  assert.equal(name({ id: "clubs-table", label: "Club row" }), "Club row");
  assert.equal(name({ id: "clubs-table", role: "play" }), "Clubs");
  assert.equal(name({ id: "deck", role: "stock" }), "the stock");
});

test("piles in the middle are named by what they are", () => {
  assert.equal(name({ role: "discard" }), "the discard pile");
  assert.equal(name({ role: "play" }), "the table");
  assert.equal(name({ role: "aside" }), "the cards set aside");
});

test("a seat's piles are named by whose they are", () => {
  assert.equal(name({ role: "hand", ownerId: "S" }), "your hand");
  assert.equal(name({ role: "hand", ownerId: "E" }), "Ben's hand");
  assert.equal(name({ role: "tableau", ownerId: "W" }), "Dan's cards");
  assert.equal(name({ role: "laid", ownerId: "S" }), "your cards");
  assert.equal(name({ role: "won", ownerId: "N" }), "Anna's won cards");
});

test("a team's piles are named by the team", () => {
  assert.equal(name({ role: "laid", team: ["N", "S"] }), "your team's cards");
  assert.equal(
    name({ role: "won", team: ["E", "W"] }),
    "Ben and Dan's won cards"
  );
});

test("no name is ever a pile's id", () => {
  for (const role of [undefined, "stock", "play", "laid"] as const) {
    assert.notEqual(name({ id: "x-pile", role }), "x-pile");
    assert.notEqual(name({ id: "x-pile", role, ownerId: "E" }), "x-pile");
  }
});
