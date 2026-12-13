/**
 * Burraco checked against Pagat (https://www.pagat.com/rummy/burraco.html):
 * every expected value comes from the source's rules.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameState } from "../shared/schemas.js";
import {
  build,
  dealt,
  labelsOf,
  move,
  ok,
  rules,
  type Built,
} from "./burraco-position.js";

const burraco = ["3♠", "4♠", "5♠", "6♠", "7♠", "8♠", "9♠"];

/** The seat lays `cards` from hand as a new meld of its team. */
const meld = (built: Built, cards: string[], slot = 1) =>
  move(
    built.state,
    built.seat,
    `${built.seat}-hand`,
    `${built.team}-meld-${slot}`,
    built.ids(cards)
  );

/** The seat adds `card` from its hand to its team's meld in `slot`. */
const add = (state: GameState, built: Built, card: number, slot = 1) =>
  move(state, built.seat, `${built.seat}-hand`, `${built.team}-meld-${slot}`, [
    card,
  ]);

/** The seat closes by discarding its single card. */
const close = (built: Built) =>
  ok(
    move(
      built.state,
      built.seat,
      `${built.seat}-hand`,
      "discard",
      built.state.piles[`${built.seat}-hand`].cardIds
    )
  );

test("Burraco deal: '11 cards per hand, two 11-card pozzetti, a 41-card face-down stock, and one face-up discard'", async () => {
  const state = await dealt("BURRACO-SOURCE-1");
  for (const seat of ["S", "W", "N", "E"]) {
    assert.equal(state.piles[`${seat}-hand`].cardIds.length, 11);
  }
  assert.equal(state.piles["pozzetto-1"].cardIds.length, 11);
  assert.equal(state.piles["pozzetto-2"].cardIds.length, 11);
  assert.equal(state.piles.deck.cardIds.length, 41);
  assert.equal(state.piles.discard.cardIds.length, 1);
  assert.equal(
    Object.values(state.cards).filter((c) => c.rank === "JOKER").length,
    4
  );
});

test("Burraco card values: 'Joker 30 points; each two 20; each ace 15; each K, Q, J, 10, 9, or 8 is 10; each 7 through 3 is 5'", async () => {
  const built = await build({
    hand: ["K♣"],
    melds: [burraco],
    pozzettoTaken: true,
    partnerHand: ["Joker", "2♦", "A♦", "8♦", "7♦", "3♦"],
    leftHand: ["4♣"],
    rightHand: ["3♣"],
  });
  const after = await close(built);
  // spades 45 + clean 200 + closing 100 - (30 + 20 + 15 + 10 + 5 + 5)
  assert.equal(rules(after).lastHandScores[built.team], 345 - 85);
});

test("Burraco scoring: 'a team that has not taken its pozzetto, minus 100 points', and no closing bonus for it", async () => {
  const built = await build({
    hand: ["K♣"],
    melds: [burraco],
    pozzettoTaken: true,
    partnerHand: ["4♦"],
    leftHand: ["4♣"],
    rightHand: ["3♣"],
    opponentMelds: [["J♦", "J♣", "J♥", "J♠", "J♦", "J♣", "J♥"]],
  });
  const after = await close(built);
  // The others: jacks 70 + clean burraco 200 - 5 - 5 - 100.
  assert.equal(rules(after).lastHandScores[built.opponents], 160);
});

test("Burraco: 'Taking the discard pile is always allowed. There is no minimum meld requirement and no freezing card. The whole pile must go into the hand'", async () => {
  const built = await build({
    hand: ["K♣", "Q♦"],
    discard: ["Joker", "3♣", "9♥", "2♦", "5♠"],
    turnPhase: "must-draw",
  });
  const top = built.state.piles.discard.cardIds.at(-1)!;
  const after = await ok(
    move(built.state, built.seat, "discard", `${built.seat}-hand`, [top])
  );
  assert.equal(after.piles.discard.cardIds.length, 0);
  assert.equal(after.piles[`${built.seat}-hand`].cardIds.length, 7);
});

test("Burraco: 'if the discard pile has only one card, a player cannot take it and discard that same card', but an identical card from hand may go", async () => {
  const built = await build({
    hand: ["K♣", "9♠", "Q♦"],
    discard: ["9♠"],
    turnPhase: "must-draw",
  });
  const [taken9] = built.state.piles.discard.cardIds;
  const [held9] = built.ids(["9♠"]);
  const after = await ok(
    move(built.state, built.seat, "discard", `${built.seat}-hand`, [taken9])
  );
  const same = await move(after, built.seat, `${built.seat}-hand`, "discard", [
    taken9,
  ]);
  assert.equal(same.valid, false);
  const twin = await move(after, built.seat, `${built.seat}-hand`, "discard", [
    held9,
  ]);
  assert.ok(twin.valid, JSON.stringify(twin));
});

test("Burraco: 'The top card of a picked-up pile may be discarded' when the pile held more than one card", async () => {
  const built = await build({
    hand: ["K♣", "Q♦"],
    discard: ["3♣", "9♥"],
    turnPhase: "must-draw",
  });
  const top = built.state.piles.discard.cardIds.at(-1)!;
  const after = await ok(
    move(built.state, built.seat, "discard", `${built.seat}-hand`, [top])
  );
  const back = await move(after, built.seat, `${built.seat}-hand`, "discard", [
    top,
  ]);
  assert.ok(back.valid, JSON.stringify(back));
});

test("Burraco sets: 'A two is never natural in a set ... A set may contain at most one wild card'", async () => {
  const built = await build({ hand: ["9♣", "9♦", "2♥", "Joker", "K♣"] });
  const set = await ok(meld(built, ["9♣", "9♦", "2♥"]));
  const second = await add(set, built, built.ids(["Joker"])[0]);
  assert.equal(second.valid, false);
});

test("Burraco sets: 'A set cannot be made entirely of twos and/or jokers'", async () => {
  const built = await build({ hand: ["2♣", "2♦", "Joker", "K♣", "Q♦"] });
  const result = await meld(built, ["2♣", "2♦", "Joker"]);
  assert.equal(result.valid, false);
});

test("Burraco sets: three or more cards of one rank from A down to 3", async () => {
  const built = await build({ hand: ["A♣", "A♦", "A♥", "K♣", "Q♦"] });
  assert.ok((await meld(built, ["A♣", "A♦", "A♥"])).valid);
});

test("Burraco sequences: 'A natural two of the correct suit, placed below the three, counts as natural, so a sequence may hold two twos or a two and a joker'", async () => {
  const twos = await build({ hand: ["2♥", "3♥", "2♠", "5♥", "K♣", "Q♦"] });
  assert.ok((await meld(twos, ["2♥", "3♥", "2♠", "5♥"])).valid);
  const joker = await build({ hand: ["2♥", "3♥", "Joker", "5♥", "K♣", "Q♦"] });
  assert.ok((await meld(joker, ["2♥", "3♥", "Joker", "5♥"])).valid);
});

test("Burraco sequences: 'A sequence may contain at most one wild card'", async () => {
  const built = await build({
    hand: ["5♥", "Joker", "7♥", "2♠", "K♣", "Q♦"],
  });
  const result = await meld(built, ["5♥", "Joker", "7♥", "2♠"]);
  assert.equal(result.valid, false);
});

test("Burraco sequences: 'Ace may be high (above K) or low (below 2), but not at both ends'", async () => {
  const high = await build({ hand: ["Q♥", "K♥", "A♥", "9♣", "8♦"] });
  assert.ok((await meld(high, ["Q♥", "K♥", "A♥"])).valid);
  const low = await build({ hand: ["A♥", "2♥", "3♥", "9♣", "8♦"] });
  assert.ok((await meld(low, ["A♥", "2♥", "3♥"])).valid);
  // With the 2 natural or wild, K-A-2-3 needs the ace at both ends.
  const round = await build({ hand: ["K♥", "A♥", "2♥", "3♥", "9♣", "8♦"] });
  assert.equal((await meld(round, ["K♥", "A♥", "2♥", "3♥"])).valid, false);
});

test("Burraco: 'A team may hold two sequences in the same suit'", async () => {
  const built = await build({
    hand: ["9♥", "10♥", "J♥", "K♣", "Q♦"],
    melds: [["3♥", "4♥", "5♥"]],
  });
  const result = await meld(built, ["9♥", "10♥", "J♥"], 2);
  assert.ok(result.valid, JSON.stringify(result));
});

test("Burraco: 'A wild card may be replaced only by the natural card it represents. It cannot be swapped for another wild card'", async () => {
  const built = await build({
    hand: ["2♣", "K♣", "Q♦"],
    melds: [["5♥", "Joker", "7♥"]],
  });
  const result = await add(built.state, built, built.ids(["2♣"])[0]);
  assert.equal(result.valid, false);
});

test("Burraco: 'A team that has not yet taken a pozzetto may discard a wild card as its final card to take one'", async () => {
  const built = await build({ hand: ["Joker"] });
  const after = await close(built);
  assert.equal(rules(after).hasTakenPozzetto[built.team], true);
  assert.equal(rules(after).hasDealt, true, "the hand goes on");
});

test("Burraco: 'The game ends when either team has a score of more than 2000 points'; exactly 2000 plays on", async () => {
  const built = await build({
    hand: ["K♣"],
    melds: [burraco],
    pozzettoTaken: true,
    partnerHand: ["4♦"],
    leftHand: ["4♣"],
    rightHand: ["3♣"],
    totalScores: { A: 1660, B: 1660 },
  });
  const after = await close(built);
  // 45 + 200 + 100 - 5 = 340
  assert.equal(rules(after).totalScores[built.team], 2000);
  assert.equal(after.winner, null);
  assert.notEqual(rules(after).phase, "ended");
});

test("Burraco: 'When the player melds the real card a wild card represents', the wild card stays in the sequence", async () => {
  const built = await build({
    hand: ["6♥", "K♣", "Q♦"],
    melds: [["5♥", "Joker", "7♥"]],
  });
  const after = await ok(add(built.state, built, built.ids(["6♥"])[0]));
  assert.deepEqual(
    [...labelsOf(after, `${built.team}-meld-1`)].sort(),
    ["5♥", "6♥", "7♥", "Joker"].sort()
  );
});

/** Adds `cards` one at a time from the seat's hand to its team's meld 1. */
async function addAll(built: Built, cards: string[]) {
  let state = built.state;
  const ids = built.ids(cards);
  for (const id of ids) {
    const result = await add(state, built, id);
    if (!result.valid) return result;
    state = result.state;
  }
  return { valid: true as const, state };
}

for (const card of ["4♦", "5♦", "8♦", "9♦"]) {
  test(`Burraco: a sequence 2-6-7 with the wild at the lower end 'can nevertheless be extended in either direction, in this case by the 4, 5, 8 or 9' (${card})`, async () => {
    const built = await build({
      hand: [card, "K♣", "Q♣"],
      melds: [["2♣", "6♦", "7♦"]],
    });
    const result = await addAll(built, [card]);
    assert.ok(result.valid, JSON.stringify(result));
  });
}

for (const card of ["6♦", "7♦", "J♦", "Q♦"]) {
  test(`Burraco: '8-joker-10 ... add the 9, making joker-8-9-10. The sequence can then be further extended by adding the 6, 7, J or Q' (${card})`, async () => {
    const built = await build({
      hand: ["9♦", card, "K♣", "Q♣"],
      melds: [["8♦", "Joker", "10♦"]],
    });
    const result = await addAll(built, ["9♦", card]);
    assert.ok(result.valid, JSON.stringify(result));
  });
}

test("Burraco: '3-4-2-6 ... the only card that can replace the 2 in this sequence is the 5'; then the A and a joker make a burraco", async () => {
  const position = {
    hand: ["A♦", "Joker", "5♦", "K♣", "Q♣"],
    melds: [["3♦", "4♦", "2♦", "6♦"]],
  };
  const swap = await addAll(await build(position), ["Joker"]);
  assert.equal(swap.valid, false);
  const built = await build(position);
  const result = await addAll(built, ["5♦", "A♦", "Joker"]);
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(result.state.piles[`${built.team}-meld-1`].cardIds.length, 7);
});

test("Burraco: 'with 2-3-4-5-6-7 on the table, a 9 can be added from hand to make a dirty burraco 3-4-5-6-7-2-9'; the 8 makes it clean again", async () => {
  const built = await build({
    hand: ["9♦", "8♦", "K♣", "Q♣"],
    melds: [["2♦", "3♦", "4♦", "5♦", "6♦", "7♦"]],
  });
  const nine = await addAll(built, ["9♦"]);
  assert.ok(nine.valid, JSON.stringify(nine));
  const eight = await addAll({ ...built, state: nine.state }, ["8♦"]);
  assert.ok(eight.valid, JSON.stringify(eight));
  assert.deepEqual(labelsOf(eight.state, `${built.team}-meld-1`), [
    "2♦",
    "3♦",
    "4♦",
    "5♦",
    "6♦",
    "7♦",
    "8♦",
    "9♦",
  ]);
});
