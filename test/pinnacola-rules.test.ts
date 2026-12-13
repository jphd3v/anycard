import { test } from "node:test";
import assert from "node:assert/strict";
import { english } from "../shared/phrase.js";

import {
  build,
  goOut,
  move,
  pinnacola,
  poker,
  rules,
} from "./pinnacola-position.js";

const { stepIntent } = await import("./integration/runner/validate.js");

test("a Pinnacola team that goes out scores its melds plus 100, less its hands", async () => {
  const after = await goOut({
    melds: {
      A: [pinnacola, poker, ["7♠", "8♠", "9♠"]],
      B: [["5♣", "5♦", "5♥"]],
    },
  });
  // A: cards 55 + 40 + 30 doubled by the pinnacola, poker 80, closing 100,
  // North's 3♣ -5. B: 15, West's A♦ -15, East's joker -25.
  assert.deepEqual(rules(after).teamScores, { A: 425, B: -25 });
  assert.equal(rules(after).phase, "dealing");
  assert.equal(rules(after).hasDealt, false);
  assert.equal(after.winner, null);
});

test("Pinnacola pokers score 40 for 2-5, 80 for 6-K and 120 for aces", async () => {
  const after = await goOut({
    melds: {
      A: [
        pinnacola,
        ["9♣", "9♦", "9♥", "9♠"],
        ["A♣", "A♦", "A♥", "A♠"],
        ["5♣", "5♦", "5♥", "5♠"],
      ],
    },
  });
  // cards (55 + 40 + 60 + 20) x 2, pokers 80 + 120 + 40, closing 100,
  // North's 3♣ -5
  assert.equal(rules(after).teamScores.A, 685);
});

test("a Pinnacola poker of jokers scores 500", async () => {
  const after = await goOut({
    melds: { A: [pinnacola, ["JOKER", "JOKER", "JOKER", "JOKER"]] },
    E: ["4♣"],
  });
  // cards (55 + 100) x 2, poker 500, closing 100, North's 3♣ -5
  assert.equal(rules(after).teamScores.A, 905);
});

test("a clean Pinnacola pinnacola doubles the team's meld cards but not its bonuses", async () => {
  const after = await goOut({
    melds: { A: [pinnacola, ["Q♣", "Q♦", "Q♥"], poker] },
  });
  // (55 + 30 + 40) x 2 + poker 80 + closing 100 - 5
  assert.equal(rules(after).teamScores.A, 425);
});

test("a Pinnacola 7-card run with a joker is no pinnacola, so its team can't close", async () => {
  const state = await build({
    hands: { S: ["K♥"] },
    melds: { A: [["3♥", "4♥", "JOKER", "6♥", "7♥", "8♥", "9♥"], poker] },
  });
  const result = await move(state, "S-hand", "discard", ["K♥"]);
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /pinnacola and a poker/);
});

test("a Pinnacola black two is an ordinary card worth 5", async () => {
  const after = await goOut({
    melds: { A: [pinnacola, poker, ["2♠", "3♠", "4♠"]] },
    N: ["2♣"],
  });
  // (55 + 40 + 15) x 2 + poker 80 + closing 100 - North's 2♣ 5
  assert.equal(rules(after).teamScores.A, 395);

  const state = await build({
    hands: { S: ["7♥", "8♥", "2♠", "9♣", "4♦"] },
  });
  const wild = await move(state, "S-hand", "A-meld-0", ["7♥", "8♥", "2♠"]);
  assert.equal(wild.valid, false);
});

const aceToKing = (suit: string) =>
  ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"].map(
    (rank) => `${rank}${suit}`
  );

test("a Pinnacola pinnacolone, a clean run from ace to ace, scores 1500, closes the hand and wins the match when melded", async () => {
  const state = await build({
    hands: { S: ["A♥", "Q♣", "K♣"] },
    melds: { A: [aceToKing("♥")] },
    teamScores: { A: 200, B: 600 },
  });
  const result = await move(state, "S-hand", "A-meld-0", ["A♥"]);
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(result.state.winner, "Team A");
  assert.equal(rules(result.state).phase, "ended");
  assert.equal(result.state.currentPlayer, null);
  // A: run cards 130 doubled as a clean run + 1500 + closing 100, less
  // South's 20 and North's 3♣ 5. B: less West's 4♠ 5 and East's 6♠ 10.
  assert.deepEqual(rules(result.state).teamScores, { A: 2035, B: 585 });
});

test("a Pinnacola pinnacolone may be completed with the last card in hand", async () => {
  const state = await build({
    hands: { S: ["A♥"] },
    melds: { A: [aceToKing("♥")] },
  });
  const result = await move(state, "S-hand", "A-meld-0", ["A♥"]);
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(result.state.winner, "Team A");
});

test("a Pinnacola clean run from ace to king is no pinnacolone", async () => {
  const state = await build({
    hands: { S: ["K♥", "Q♣", "4♦"] },
    melds: { A: [aceToKing("♥").slice(0, 12)] },
  });
  const result = await move(state, "S-hand", "A-meld-0", ["K♥"]);
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(result.state.winner, null);
  assert.equal(rules(result.state).phase, "playing");
});

test("a Pinnacola run holds two aces only as a clean pinnacolone", async () => {
  const short = await build({
    hands: { S: ["A♥", "Q♣"] },
    melds: { A: [["A♥", "2♥", "3♥"]] },
  });
  const refused = await move(short, "S-hand", "A-meld-0", ["A♥"]);
  assert.equal(refused.valid, false);

  const withJoker = aceToKing("♥");
  withJoker[6] = "JOKER";
  const dirty = await build({
    hands: { S: ["A♥", "Q♣"] },
    melds: { A: [withJoker] },
  });
  const alsoRefused = await move(dirty, "S-hand", "A-meld-0", ["A♥"]);
  assert.equal(alsoRefused.valid, false);
});

test("a Pinnacola partnership match ends once a team has 1500, and the higher total wins", async () => {
  const after = await goOut({
    melds: { A: [pinnacola, poker], B: [["5♣", "5♦", "5♥"]] },
    teamScores: { A: 1200, B: 1490 },
  });
  assert.deepEqual(rules(after).teamScores, { A: 1565, B: 1465 });
  assert.equal(after.winner, "Team A");
  assert.equal(rules(after).phase, "ended");
});

test("a Pinnacola match goes on past 1000", async () => {
  const after = await goOut({
    melds: { A: [pinnacola, poker], B: [["5♣", "5♦", "5♥"]] },
    teamScores: { A: 700, B: 990 },
  });
  assert.deepEqual(rules(after).teamScores, { A: 1065, B: 965 });
  assert.equal(after.winner, null);
  assert.equal(rules(after).phase, "dealing");
});

test("a Pinnacola match whose totals are level at 1500 or more is a tie", async () => {
  const after = await goOut({
    melds: { A: [pinnacola, poker], B: [["5♣", "5♦", "5♥"]] },
    teamScores: { A: 1200, B: 1590 },
  });
  assert.deepEqual(rules(after).teamScores, { A: 1565, B: 1565 });
  assert.equal(after.winner, null);
  assert.deepEqual(after.outcome, { kind: "tie" });
  assert.equal(rules(after).phase, "ended");
});

test("a Pinnacola discard pickup needs the deepest card to be melded at once", async () => {
  const state = await build({
    hands: { S: ["K♣", "K♥", "3♦", "7♠"] },
    discard: ["4♣", "Q♦", "K♦"],
    turnPhase: "must-draw",
  });
  const refused = await move(state, "discard", "S-hand", ["Q♦"]);
  assert.equal(refused.valid, false);
  assert.match(english(refused.reason), /deepest card can be melded/);

  const taken = await move(state, "discard", "S-hand", ["K♦"]);
  assert.ok(taken.valid, JSON.stringify(taken));
  assert.equal(rules(taken.state).turnPhase, "must-meld-deepest");
  assert.deepEqual(taken.state.piles.discard.cardIds.length, 2);

  const early = await move(taken.state, "S-hand", "discard", ["3♦"]);
  assert.equal(early.valid, false);

  const melded = await move(taken.state, "S-hand", "A-meld-0", [
    "K♣",
    "K♥",
    "K♦",
  ]);
  assert.ok(melded.valid, JSON.stringify(melded));
  assert.equal(rules(melded.state).turnPhase, "play-or-discard");
});

test("a Pinnacola pickup takes the chosen card and every card discarded after it", async () => {
  const state = await build({
    hands: { S: ["K♣", "K♥", "3♦"] },
    discard: ["4♣", "K♦", "9♠", "5♥"],
    turnPhase: "must-draw",
  });
  const taken = await move(state, "discard", "S-hand", ["K♦"]);
  assert.ok(taken.valid, JSON.stringify(taken));
  assert.deepEqual(
    taken.state.piles.discard.cardIds.map((id) => taken.state.cards[id].label),
    ["4♣"]
  );
  assert.equal(taken.state.piles["S-hand"].cardIds.length, 6);
});

test("a Pinnacola joker may change place in its meld", async () => {
  const state = await build({
    hands: { S: ["9♣", "4♦"] },
    melds: { A: [["7♥", "8♥", "JOKER"]] },
  });
  const reordered = await move(state, "A-meld-0", "A-meld-0", ["JOKER"], {
    targetIndex: 0,
  });
  assert.ok(reordered.valid, JSON.stringify(reordered));
  assert.deepEqual(
    reordered.state.piles["A-meld-0"].cardIds.map(
      (id) => reordered.state.cards[id].label
    ),
    ["JOKER", "7♥", "8♥"]
  );
});

test("a Pinnacola joker is replaced by the card it stands for and must be melded again", async () => {
  const state = await build({
    hands: { S: ["6♥", "9♣", "4♦"] },
    melds: {
      A: [
        ["5♥", "JOKER", "7♥"],
        ["Q♣", "Q♦", "Q♥"],
      ],
    },
  });
  const replaced = await move(state, "S-hand", "A-meld-0", ["6♥"]);
  assert.ok(replaced.valid, JSON.stringify(replaced));
  assert.equal(rules(replaced.state).turnPhase, "must-reuse-joker");
  const jokerId = rules(replaced.state).mandatoryMeldCardId!;
  assert.equal(replaced.state.cards[jokerId].rank, "JOKER");
  assert.ok(replaced.state.piles["S-hand"].cardIds.includes(jokerId));

  const discard = await move(replaced.state, "S-hand", "discard", ["9♣"]);
  assert.equal(discard.valid, false);

  const reused = await move(replaced.state, "S-hand", "A-meld-1", ["JOKER"]);
  assert.ok(reused.valid, JSON.stringify(reused));
  assert.equal(rules(reused.state).turnPhase, "play-or-discard");
});

/**
 * Melds keep no record of which end a joker holds, so a natural at either
 * end of a run counts as the card the joker stands for.
 */
test("a Pinnacola joker at the end of a run is replaced by a card at either end", async () => {
  const state = await build({
    hands: { S: ["4♥", "9♣", "4♦"] },
    melds: {
      A: [
        ["5♥", "6♥", "JOKER"],
        ["Q♣", "Q♦", "Q♥"],
      ],
    },
  });
  const replaced = await move(state, "S-hand", "A-meld-0", ["4♥"]);
  assert.ok(replaced.valid, JSON.stringify(replaced));
  assert.equal(rules(replaced.state).turnPhase, "must-reuse-joker");
});

test("a Pinnacola tris of jokers is a meld, with no bonus", async () => {
  const state = await build({
    hands: { S: ["JOKER", "JOKER", "JOKER", "9♣", "4♦"] },
  });
  const result = await move(state, "S-hand", "A-meld-0", [
    "JOKER",
    "JOKER",
    "JOKER",
  ]);
  assert.ok(result.valid, JSON.stringify(result));
});

test("a Pinnacola seat can't discard while a team meld has fewer than 3 cards", async () => {
  const state = await build({
    hands: { S: ["9♣", "4♦"] },
    melds: { A: [["7♥", "8♥"]] },
  });
  const result = await move(state, "S-hand", "discard", ["9♣"]);
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /at least 3 cards/);
});

test("a Pinnacola hand ends with no closing bonus when the stock is empty and no pickup is legal", async () => {
  const state = await build({
    hands: { S: ["3♣", "4♦"], N: ["5♠"], W: ["K♠"], E: ["9♦"] },
    melds: { A: [["7♥", "8♥", "9♥"]], B: [["J♣", "J♦", "J♥"]] },
    discard: ["Q♠"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const result = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "S",
    action: "end-hand-blocked",
  });
  assert.ok(result.valid, JSON.stringify(result));
  // A: 30 - 10 (South) - 5 (North). B: 30 - 10 (West) - East's hand.
  const east = state.piles["E-hand"].cardIds.map((id) => state.cards[id]);
  const eastPoints = east.reduce(
    (sum, card) =>
      sum +
      (card.rank === "JOKER"
        ? 25
        : card.rank === "A"
          ? 15
          : ["2", "3", "4", "5"].includes(card.rank!)
            ? 5
            : 10),
    0
  );
  assert.deepEqual(rules(result.state).teamScores, {
    A: 15,
    B: 20 - eastPoints,
  });
  assert.equal(rules(result.state).phase, "dealing");
  assert.equal(result.state.currentPlayer, null);
});

test("a Pinnacola seat facing an empty stock must take a legal pickup", async () => {
  const state = await build({
    hands: { S: ["3♣", "4♦"] },
    melds: { A: [["7♥", "8♥", "9♥"]] },
    discard: ["10♥"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const result = await stepIntent(state, [], {
    type: "action",
    gameId: state.gameId,
    playerId: "S",
    action: "end-hand-blocked",
  });
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /must take from the discard pile/);
});
