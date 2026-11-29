import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RANK_TO_NUM,
  isBlackSuit,
  rankNumber,
  wildCardRule,
} from "../backend/src/rules/util/melds.js";

const card = (rank: string, suit: string) => ({ id: 1, rank, suit });

test("ranks run ace low to king", () => {
  assert.equal(RANK_TO_NUM.A, 1);
  assert.equal(RANK_TO_NUM["10"], 10);
  assert.equal(RANK_TO_NUM.K, 13);
  assert.equal(rankNumber("JOKER"), -1);
});

test("black suits are known by name and by symbol", () => {
  for (const suit of ["clubs", "spades", "♣", "♠"])
    assert.ok(isBlackSuit(suit));
  for (const suit of ["hearts", "diamonds", "♥", "♦"])
    assert.ok(!isBlackSuit(suit));
});

test("a game names which twos are wild, and jokers always are", () => {
  const all = wildCardRule("all");
  const black = wildCardRule("black");
  const none = wildCardRule("none");
  for (const rule of [all, black, none])
    assert.ok(rule(card("JOKER", "joker")));
  assert.ok(all(card("2", "hearts")) && all(card("2", "♠")));
  assert.ok(black(card("2", "♠")) && black(card("2", "clubs")));
  assert.ok(!black(card("2", "♥")) && !black(card("2", "diamonds")));
  assert.ok(!none(card("2", "♠")));
  assert.ok(!all(card("3", "♠")));
});
