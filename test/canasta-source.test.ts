/**
 * Classic Canasta checked against Pagat
 * (https://www.pagat.com/rummy/canasta.html#classic): every expected value
 * comes from the source's rules and worked examples.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameState } from "../shared/schemas.js";
import { english } from "../shared/phrase.js";
import {
  act,
  build,
  goOut,
  kings,
  move,
  rules,
  type Position,
} from "./canasta-position.js";

const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { stepIntent } = await import("./integration/runner/validate.js");

const labels = (state: GameState, pileId: string) =>
  state.piles[pileId].cardIds.map((id) => state.cards[id].label!);

/** Runs South's moves in order and returns the last result. */
async function play(
  position: Position,
  steps: [from: string, to: string, cards: string[]][]
) {
  let state = await build(position);
  let result: Awaited<ReturnType<typeof move>> | null = null;
  for (const [from, to, cards] of steps) {
    result = await move(state, from, to, cards);
    if (!result.valid) return result;
    state = result.state;
  }
  return result!;
}

test("Canasta deal: 'Each player gets 11 cards', red threes are laid out and replaced, and the discard pile starts on a card that is neither wild nor a red three", async () => {
  for (let n = 1; n <= 6; n++) {
    const fresh: GameState = {
      ...loadAndValidateGameConfig("canasta", `CANASTA-SOURCE-DEAL-${n}`),
      gameId: "canasta-source",
    };
    const started = await stepIntent(fresh, [], {
      type: "action",
      gameId: fresh.gameId,
      playerId: "S",
      action: "start-game",
    });
    assert.ok(started.valid);
    const state = started.state;
    for (const seat of ["S", "W", "N", "E"]) {
      const hand = labels(state, `${seat}-hand`);
      assert.equal(hand.length, 11, `${seat} holds 11 cards`);
      assert.ok(!hand.some((l) => l === "3♥" || l === "3♦"));
    }
    const discard = labels(state, "discard");
    const top = discard[discard.length - 1];
    assert.ok(!["Joker", "3♥", "3♦"].includes(top) && !top.startsWith("2"));
    const redThrees =
      state.piles["A-red3"].cardIds.length +
      state.piles["B-red3"].cardIds.length;
    assert.equal(
      state.piles.deck.cardIds.length + discard.length + 44 + redThrees,
      108
    );
  }
});

test("Canasta card values: 'Jokers 50, aces and twos 20, K to 8 10, 7 to 4 5' and a black three 5, counted against the hand", async () => {
  const state = await build({
    hands: {
      S: ["9♣"],
      N: ["Joker", "A♦", "2♥", "K♠", "8♦", "7♦", "4♦", "3♠"],
    },
    melds: { A: { K: kings } },
  });
  const out = await move(state, "S-hand", "discard", ["9♣"]);
  assert.ok(out.valid, JSON.stringify(out));
  // "a natural canasta of seven kings is worth 570 (500 + 70)", going out
  // 100, North's hand 50 + 20 + 20 + 10 + 10 + 5 + 5 + 5 = 125.
  assert.equal(rules(out.state).lastHandScore.A, 570 + 100 - 125);
});

test("Canasta's score after a hand lists what each team scored, without the live table", async () => {
  const state = await build({
    hands: {
      S: ["9♣"],
      N: ["Joker", "A♦", "2♥", "K♠", "8♦", "7♦", "4♦", "3♠"],
    },
    melds: { A: { K: kings } },
  });
  const out = await move(state, "S-hand", "discard", ["9♣"]);
  assert.ok(out.valid, JSON.stringify(out));
  const board = out.state.scoreboards[0];
  const grid: string[][] = Array.from({ length: board.rows }, () =>
    Array.from({ length: board.cols }, () => "")
  );
  for (const cell of board.cells) grid[cell.row][cell.col] = english(cell.text);
  const rowOf = (label: string) => grid.find((row) => row[0] === label);
  assert.equal(rowOf("Melded cards")?.[1], "+70");
  assert.equal(rowOf("Canastas")?.[1], "+500");
  assert.equal(rowOf("Going out")?.[1], "+100");
  assert.equal(rowOf("Cards in hand")?.[1], "−125");
  assert.equal(rowOf("Hand 1")?.[1], "545");
  assert.equal(rowOf("Red threes"), undefined);
  const text = grid.flat().join(" ");
  assert.doesNotMatch(text, /Turn|Phase|Stock|Frozen|melded:/);
});

test("Canasta: 'Adding a wild card to a natural canasta makes it mixed', worth 300", async () => {
  const after = await goOut({ melds: { A: { K: [...kings, "2♣"] } } });
  // kings 70 + two 20 + mixed 300 + going out 100 - North's 4♦ 5
  assert.equal(rules(after).lastHandScore.A, 485);
});

test("Canasta: 'Naturals can be added to a complete canasta without limit'", async () => {
  const result = await play(
    { hands: { S: ["K♠", "9♣", "5♣"] }, melds: { A: { K: kings } } },
    [
      ["S-hand", "A-meld-K", ["K♠"]],
      ["S-hand", "discard", ["9♣"]],
    ]
  );
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(result.state.piles["A-meld-K"].cardIds.length, 8);
});

test("Canasta: 'A meld can have at most three wild cards'; two naturals and three wilds are a meld, a fourth wild is refused", async () => {
  const position: Position = {
    hands: { S: ["9♦", "9♥", "2♣", "2♦", "Joker", "2♥", "5♣", "6♣"] },
    melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
  };
  const five = await play(position, [
    ["S-hand", "A-meld-9", ["9♦", "9♥", "2♣", "2♦", "Joker"]],
    ["S-hand", "discard", ["5♣"]],
  ]);
  assert.ok(five.valid, JSON.stringify(five));
  const sixth = await play(position, [
    ["S-hand", "A-meld-9", ["9♦", "9♥", "2♣", "2♦", "Joker"]],
    ["S-hand", "A-meld-9", ["2♥"]],
  ]);
  assert.equal(sixth.valid, false);
});

test("Canasta: 'Each meld needs at least two naturals'; a natural and two wilds are refused", async () => {
  const result = await play(
    {
      hands: { S: ["9♦", "2♣", "Joker", "5♣", "6♣"] },
      melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
    },
    [
      ["S-hand", "A-meld-9", ["9♦", "2♣", "Joker"]],
      ["S-hand", "discard", ["5♣"]],
    ]
  );
  assert.equal(result.valid, false);
});

test("Canasta: 'Several melds can be laid down together to reach the minimum' (K-K-K and Q-Q-Q make 60 of 50)", async () => {
  const result = await play(
    { hands: { S: ["K♣", "K♦", "K♥", "Q♣", "Q♦", "Q♥", "9♦", "5♣"] } },
    [
      ["S-hand", "A-meld-K", ["K♣", "K♦", "K♥"]],
      ["S-hand", "A-meld-Q", ["Q♣", "Q♦", "Q♥"]],
      ["S-hand", "discard", ["9♦"]],
    ]
  );
  assert.ok(result.valid, JSON.stringify(result));
});

test("Canasta: red threes 'don't count toward the initial meld minimum'", async () => {
  const result = await play(
    {
      hands: { S: ["K♣", "K♦", "K♥", "9♦", "5♣"] },
      redThrees: { A: ["3♥", "3♦"] },
    },
    [
      ["S-hand", "A-meld-K", ["K♣", "K♦", "K♥"]],
      ["S-hand", "discard", ["9♦"]],
    ]
  );
  assert.equal(result.valid, false);
});

for (const [score, meld, ok] of [
  [-5, ["4♣", "4♦", "4♥"], true],
  [0, ["4♣", "4♦", "4♥"], false],
  [1495, ["A♣", "A♦", "A♥"], true],
  [1500, ["A♣", "A♦", "A♥"], false],
  [2995, ["A♣", "A♦", "A♥", "Joker"], true],
  [3000, ["A♣", "A♦", "A♥", "Joker"], false],
] as const) {
  test(`Canasta initial meld table: a side on ${score} ${ok ? "may" : "may not"} open with ${meld.join(" ")}`, async () => {
    const byRank = new Map<string, string[]>();
    for (const card of meld) {
      const rank = card === "Joker" ? meld[0].slice(0, -1) : card.slice(0, -1);
      byRank.set(rank, [...(byRank.get(rank) ?? []), card]);
    }
    const steps: [string, string, string[]][] = [...byRank].map(
      ([rank, cards]) => ["S-hand", `A-meld-${rank}`, cards]
    );
    const result = await play(
      {
        hands: { S: [...meld, "9♦", "5♣"] },
        gameScore: { A: score, B: 0 },
      },
      [...steps, ["S-hand", "discard", ["9♦"]]]
    );
    assert.equal(result.valid, ok, JSON.stringify(result));
  });
}

test("Canasta unfrozen pile: 'a five is on top, another five is buried. One five in your hand is not enough'", async () => {
  const result = await play(
    {
      hands: { S: ["5♥", "9♣", "K♠"] },
      melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
      discard: ["5♦", "J♣", "5♣"],
      turnPhase: "must-draw",
    },
    [["discard", "A-meld-5", ["5♣"]]]
  );
  assert.equal(result.valid, false);
});

test("Canasta unfrozen pile: 'With two fives in hand, meld them with the top five, take the pile, then add the buried five'", async () => {
  const result = await play(
    {
      hands: { S: ["5♥", "5♠", "9♣", "K♠"] },
      melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
      discard: ["5♦", "J♣", "5♣"],
      turnPhase: "must-draw",
    },
    [
      ["discard", "A-meld-5", ["5♣"]],
      ["S-hand", "A-meld-5", ["5♦"]],
      ["S-hand", "discard", ["J♣"]],
    ]
  );
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(result.state.piles["A-meld-5"].cardIds.length, 4);
});

test("Canasta frozen pile: 'your side has four sevens. A seven is discarded. You can take the pile only with two more sevens in hand'", async () => {
  const position = (hand: string[]): Position => ({
    hands: { S: [...hand, "9♣", "K♠"] },
    melds: { A: { 7: ["7♣", "7♦", "7♥", "7♠"] } },
    discard: ["2♦", "J♣", "7♣"],
    turnPhase: "must-draw",
  });
  const one = await play(position(["7♦"]), [["discard", "A-meld-7", ["7♣"]]]);
  assert.equal(one.valid, false);
  const two = await play(position(["7♦", "7♥"]), [
    ["discard", "A-meld-7", ["7♣"]],
  ]);
  assert.ok(two.valid, JSON.stringify(two));
  // "which makes a canasta"
  assert.equal(two.state.piles["A-meld-7"].cardIds.length, 7);
});

test("Canasta: the pile is 'frozen against your side if your side hasn't melded yet', so a natural and a wild don't take it", async () => {
  const result = await play(
    {
      hands: { S: ["9♥", "Joker", "K♠", "Q♠"] },
      discard: ["J♣", "9♦"],
      turnPhase: "must-draw",
    },
    [["discard", "A-meld-9", ["9♦"]]]
  );
  assert.equal(result.valid, false);
});

test("Canasta: a pile started by 'a red three ... freezes the pile', so a natural and a wild don't take it", async () => {
  const result = await play(
    {
      hands: { S: ["9♥", "2♣", "K♠", "Q♠"] },
      melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
      discard: ["3♥", "9♦"],
      turnPhase: "must-draw",
    },
    [["discard", "A-meld-9", ["9♦"]]]
  );
  assert.equal(result.valid, false);
});

test("Canasta: a red three in a taken pile is laid out, and 'no replacement is drawn'", async () => {
  const state = await build({
    hands: { S: ["9♥", "9♠", "K♠", "Q♠"] },
    melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
    discard: ["3♥", "9♦"],
    turnPhase: "must-draw",
  });
  const deck = state.piles.deck.cardIds.length;
  const result = await move(state, "discard", "A-meld-9", ["9♦"]);
  assert.ok(result.valid, JSON.stringify(result));
  assert.deepEqual(labels(result.state, "A-red3"), ["3♥"]);
  assert.equal(result.state.piles.deck.cardIds.length, deck);
  assert.deepEqual(labels(result.state, "S-hand").sort(), ["K♠", "Q♠"]);
});

for (const top of ["3♠", "2♣", "Joker"]) {
  test(`Canasta: 'You can never take a pile whose top card is a wild card or a black three' (${top})`, async () => {
    const state = await build({
      hands: { S: ["9♥", "9♠", "K♠", "Q♠"] },
      melds: { A: { 9: ["9♣", "9♦", "9♥"] } },
      discard: ["5♣", top],
      turnPhase: "must-draw",
    });
    const result = await move(state, "discard", "A-meld-9", [top]);
    assert.equal(result.valid, false);
  });
}

test("Canasta initial meld example: 'a king is on top ... You hold two kings, two queens, and a two. With a 50 minimum, meld K-K-K and Q-Q-2 ... for 70 points. You may then add the buried king and queen'", async () => {
  const result = await play(
    {
      hands: { S: ["K♣", "K♦", "Q♣", "Q♦", "2♣", "9♣", "5♠"] },
      discard: ["K♥", "Q♥", "K♠"],
      turnPhase: "must-draw",
    },
    [
      ["discard", "A-meld-K", ["K♠"]],
      ["S-hand", "A-meld-Q", ["Q♣", "Q♦", "2♣"]],
      ["S-hand", "A-meld-K", ["K♥"]],
      ["S-hand", "A-meld-Q", ["Q♥"]],
      ["S-hand", "discard", ["9♣"]],
    ]
  );
  assert.ok(result.valid, JSON.stringify(result));
});

test("Canasta initial meld example: 'With a 90 minimum this fails, because the buried cards don't count toward the minimum'", async () => {
  const position: Position = {
    hands: { S: ["K♣", "K♦", "Q♣", "Q♦", "2♣", "9♣", "5♠"] },
    discard: ["K♥", "Q♥", "K♠"],
    turnPhase: "must-draw",
    gameScore: { A: 1500, B: 0 },
  };
  const result = await play(position, [
    ["discard", "A-meld-K", ["K♠"]],
    ["S-hand", "A-meld-Q", ["Q♣", "Q♦", "2♣"]],
    ["S-hand", "A-meld-K", ["K♥"]],
    ["S-hand", "A-meld-Q", ["Q♥"]],
    ["S-hand", "discard", ["9♣"]],
  ]);
  assert.equal(result.valid, false);
});

test("Canasta: a side that hasn't melded may go out concealed after drawing 'with no minimum and get the concealed bonus'", async () => {
  const fours = ["4♣", "4♣", "4♦", "4♥", "4♥", "4♠", "4♠"];
  const result = await play(
    { hands: { S: [...fours, "9♣"] }, gameScore: { A: 3000, B: 0 } },
    [
      ["S-hand", "A-meld-4", fours],
      ["S-hand", "discard", ["9♣"]],
    ]
  );
  assert.ok(result.valid, JSON.stringify(result));
  // fours 35 + natural canasta 500 + concealed 200 - North's 4♦ 5
  assert.equal(rules(result.state).lastHandScore.A, 730);
});

test("Canasta: 'A player holding exposed red threes can still do this if nothing else has been melded', and red threes 'don't prevent the concealed bonus'", async () => {
  const fours = ["4♣", "4♣", "4♦", "4♥", "4♥", "4♠", "4♠"];
  const result = await play(
    {
      hands: { S: [...fours, "9♣"] },
      redThrees: { A: ["3♥"] },
      gameScore: { A: 3000, B: 0 },
    },
    [
      ["S-hand", "A-meld-4", fours],
      ["S-hand", "discard", ["9♣"]],
    ]
  );
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(rules(result.state).lastHandScore.A, 830);
});

test("Canasta: 'You may complete the canasta and go out on the same turn'", async () => {
  const result = await play(
    {
      hands: { S: ["K♠", "9♣"] },
      melds: { A: { K: kings.slice(0, 6) } },
    },
    [
      ["S-hand", "A-meld-K", ["K♠"]],
      ["S-hand", "discard", ["9♣"]],
    ]
  );
  assert.ok(result.valid, JSON.stringify(result));
  assert.equal(rules(result.state).lastHandScore.A, 70 + 500 + 100 - 5);
});

test("Canasta: 'Before a canasta exists, you must keep at least one card after discarding'", async () => {
  const result = await play(
    {
      hands: { S: ["Q♣", "Q♦", "Q♥", "9♣"] },
      melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
    },
    [["S-hand", "A-meld-Q", ["Q♣", "Q♦", "Q♥"]]]
  );
  assert.equal(result.valid, false);
});

test("Canasta: black threes 'can't normally be melded'; three of them go down only when going out", async () => {
  const result = await play(
    {
      hands: { S: ["3♣", "3♠", "3♣", "9♦", "5♣"] },
      melds: { A: { K: kings } },
    },
    [
      ["S-hand", "A-black3-out", ["3♣"]],
      ["S-hand", "A-black3-out", ["3♠"]],
      ["S-hand", "A-black3-out", ["3♣"]],
      ["S-hand", "discard", ["9♦"]],
    ]
  );
  assert.equal(result.valid, false);
  // Refused at the first three: two other cards would stay in hand.
  assert.match(english(result.reason), /only be melded when going out/);
});

test("Canasta: black threes can't take a side out before it has a canasta", async () => {
  const result = await play(
    {
      hands: { S: ["3♣", "3♠", "3♣", "9♦"] },
      melds: { A: { K: ["K♣", "K♦", "K♥"] } },
    },
    [["S-hand", "A-black3-out", ["3♣"]]]
  );
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /needs a canasta/);
});

test("Canasta: only black threes go in the black-three meld", async () => {
  const result = await play(
    { hands: { S: ["3♣", "3♠", "3♣", "9♦"] }, melds: { A: { K: kings } } },
    [["S-hand", "A-black3-out", ["9♦"]]]
  );
  assert.equal(result.valid, false);
  assert.match(english(result.reason), /Only black threes/);
});

test("Canasta: a player may go out by melding every card, with no discard, and the hand is added to the score", async () => {
  let state = await build({
    hands: { S: ["Q♣", "Q♦", "Q♥"] },
    melds: { A: { K: kings } },
    gameScore: { A: 1000, B: 2000 },
  });
  const melded = await move(state, "S-hand", "A-meld-Q", ["Q♣", "Q♦", "Q♥"]);
  assert.ok(melded.valid, JSON.stringify(melded));
  state = melded.state;
  const out = await act(state, "go-out");
  assert.ok(out.valid, JSON.stringify(out));
  const { gameScore, lastHandScore } = rules(out.state);
  // Natural canasta 500 + kings 70 + queens 30 + going out 100, less
  // North's filler card 5.
  assert.equal(lastHandScore.A, 695);
  assert.equal(gameScore.A, 1695);
  assert.equal(gameScore.B, 2000 + lastHandScore.B);
});

test("Canasta: black threes are melded when going out 'with no wild cards'", async () => {
  const result = await play(
    {
      hands: { S: ["3♣", "3♠", "2♣", "9♦"] },
      melds: { A: { K: kings } },
    },
    [
      ["S-hand", "A-black3-out", ["3♣"]],
      ["S-hand", "A-black3-out", ["3♠"]],
      ["S-hand", "A-black3-out", ["2♣"]],
      ["S-hand", "discard", ["9♦"]],
    ]
  );
  assert.equal(result.valid, false);
});

test("Canasta: 'When one or both sides reach 5000 ... The higher total wins'", async () => {
  const after = await goOut({
    melds: { A: { K: kings }, B: { Q: ["Q♣", "Q♦", "Q♥"] } },
    gameScore: { A: 4900, B: 5100 },
  });
  // A 4900 + 665 = 5565; B 5100 + 30 - 20 - 5 = 5105.
  assert.deepEqual(rules(after).gameScore, { A: 5565, B: 5105 });
  assert.equal(after.winner, "Team A (S & N)");
});

test("Canasta: a hand that leaves both sides below 5000 doesn't end the game", async () => {
  const after = await goOut({
    melds: { A: { K: kings } },
    gameScore: { A: 4300, B: 4900 },
  });
  assert.equal(rules(after).gameScore.A, 4965);
  assert.equal(rules(after).phase, "setup");
  assert.equal(after.winner, null);
});

test("Canasta end of stock: 'You must take the discard if it isn't frozen and matches any previous meld of your side'; taking it, play goes on", async () => {
  const state = await build({
    hands: { S: ["9♣", "5♠", "6♠"] },
    melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
    discard: ["8♣"],
    deckSize: 0,
    turnPhase: "must-draw",
  });
  const taken = await move(state, "discard", "A-meld-8", ["8♣"]);
  assert.ok(taken.valid, JSON.stringify(taken));
  const discarded = await move(taken.state, "S-hand", "discard", ["9♣"]);
  assert.ok(discarded.valid, JSON.stringify(discarded));
  assert.equal(rules(discarded.state).phase, "playing");
  assert.equal(discarded.state.currentPlayer, "W");
});

test("Canasta: 'You may take the pile on your final turn and still get the bonus' for going out concealed", async () => {
  const result = await play(
    {
      hands: { S: [...kings.slice(0, 6), "9♣"] },
      melds: { A: { 8: ["8♦", "8♥", "8♠"] } },
      discard: [kings[6]],
      turnPhase: "must-draw",
    },
    [
      ["discard", "A-meld-K", [kings[6]]],
      ["S-hand", "A-meld-K", kings.slice(2, 6)],
      ["S-hand", "discard", ["9♣"]],
    ]
  );
  assert.ok(result.valid, JSON.stringify(result));
  // kings 70 + 500, eights 30, concealed 200, North's 4♦ -5
  assert.equal(rules(result.state).lastHandScore.A, 795);
});
