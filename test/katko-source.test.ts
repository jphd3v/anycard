// Expected behaviour comes from the Finnish Wikipedia article on Katko
// (https://fi.wikipedia.org/wiki/Katko_(korttipeli)), not from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameEvent, GameState } from "../shared/schemas.js";
import { configureGameData } from "../backend/src/game-data.js";
import { fsGameData } from "../backend/src/game-data-fs.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { stepIntent } from "./integration/runner/validate.js";

configureGameData(fsGameData);

type Seat = "P1" | "P2";

interface KatkoRs {
  scores: Record<Seat, number>;
  dealer: Seat;
}

function cardId(state: GameState, code: string): number {
  const suit = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" }[
    code.slice(-1)
  ];
  const entry = Object.entries(state.cards).find(
    ([, card]) => card.rank === code.slice(0, -1) && card.suit === suit
  );
  assert.ok(entry, `card ${code}`);
  return Number(entry[0]);
}

/** Hand 1, dealt by P1; P2 leads. `scores` are the points before it. */
async function hand(
  hands: Record<Seat, string[]>,
  scores: Record<Seat, number> = { P1: 0, P2: 0 }
) {
  const loaded: GameState = {
    ...loadAndValidateGameConfig("katko", "KATKO-SOURCE"),
    gameId: "katko-source",
  };
  const events: GameEvent[] = [];
  const started = await stepIntent(loaded, events, {
    type: "action",
    gameId: loaded.gameId,
    playerId: loaded.currentPlayer ?? "P2",
    action: "start-game",
  });
  assert.ok(started.valid);
  events.push(...started.engineEvents);
  const base = started.state;
  assert.equal((base.rulesState as KatkoRs).dealer, "P1");
  assert.equal(base.currentPlayer, "P2", "the player after the dealer leads");
  for (const seat of ["P1", "P2"] as const) {
    assert.equal(base.piles[`${seat}-hand`].cardIds.length, 5, "five each");
  }
  const piles = structuredClone(base.piles);
  for (const pile of Object.values(piles)) pile.cardIds = [];
  const used = new Set<number>();
  for (const seat of ["P1", "P2"] as const) {
    piles[`${seat}-hand`].cardIds = hands[seat].map((code) => {
      const id = cardId(base, code);
      used.add(id);
      return id;
    });
  }
  piles.deck.cardIds = Object.keys(base.cards)
    .map(Number)
    .filter((id) => !used.has(id));
  let state: GameState = {
    ...base,
    piles,
    rulesState: { ...(base.rulesState as object), scores },
  };
  const play = async (seat: Seat, code: string) => {
    const stepped = await stepIntent(state, events, {
      type: "move",
      gameId: state.gameId,
      playerId: seat,
      fromPileId: `${seat}-hand`,
      toPileId: "trick",
      cardId: cardId(state, code),
    });
    if (stepped.valid) {
      events.push(...stepped.engineEvents);
      state = stepped.state;
    }
    return stepped.valid;
  };
  return {
    play,
    get state() {
      return state;
    },
    get rs() {
      return state.rulesState as KatkoRs;
    },
  };
}

const HANDS: Record<Seat, string[]> = {
  P2: ["Ah", "Kh", "Qh", "Jh", "2c"],
  P1: ["3h", "4h", "5h", "6h", "As"],
};

test("Players must follow the suit led if they can", async () => {
  const h = await hand(HANDS);
  assert.ok(await h.play("P2", "Ah"));
  assert.equal(await h.play("P1", "As"), false);
  assert.ok(await h.play("P1", "3h"));
});

test("The highest card of the suit led takes the trick and its player leads next; there are no trumps", async () => {
  const h = await hand(HANDS);
  for (const [lead, follow] of [
    ["Ah", "3h"],
    ["Kh", "4h"],
    ["Qh", "5h"],
    ["Jh", "6h"],
  ]) {
    assert.ok(await h.play("P2", lead));
    assert.ok(await h.play("P1", follow));
    assert.equal(h.state.currentPlayer, "P2");
  }
  // Last trick: P2 leads the 2 of clubs; P1's ace of spades is not of the
  // suit led, so the 2 wins.
  assert.ok(await h.play("P2", "2c"));
  assert.ok(await h.play("P1", "As"));
  assert.deepEqual(h.rs.scores, { P1: 0, P2: 1 });
});

test("Only the last trick scores: one game point", async () => {
  const h = await hand({
    P2: ["2h", "3h", "4h", "5h", "6c"],
    P1: ["Ah", "Kh", "Qh", "Jh", "7c"],
  });
  for (const [lead, follow] of [
    ["2h", "Ah"],
    ["Kh", "3h"],
    ["Qh", "4h"],
    ["Jh", "5h"],
  ]) {
    const leader = h.state.currentPlayer as Seat;
    assert.ok(await h.play(leader, lead));
    assert.ok(await h.play(leader === "P1" ? "P2" : "P1", follow));
  }
  // P1 took the first four tricks; P1 leads the 7 of clubs, P2's 6 loses.
  assert.equal(h.state.currentPlayer, "P1");
  assert.ok(await h.play("P1", "7c"));
  assert.ok(await h.play("P2", "6c"));
  assert.deepEqual(h.rs.scores, { P1: 1, P2: 0 });
});

test("Cards rank from the two up to the ace", async () => {
  const h = await hand({
    P2: ["2s", "Ks", "9d", "8d", "7d"],
    P1: ["3s", "As", "10d", "6d", "5d"],
  });
  assert.ok(await h.play("P2", "2s"));
  assert.ok(await h.play("P1", "3s"));
  assert.equal(h.state.currentPlayer, "P1", "3 beats 2");
  assert.ok(await h.play("P1", "As"));
  assert.ok(await h.play("P2", "Ks"));
  assert.equal(h.state.currentPlayer, "P1", "ace beats king");
  assert.ok(await h.play("P1", "10d"));
  assert.ok(await h.play("P2", "9d"));
  assert.equal(h.state.currentPlayer, "P1", "10 beats 9");
});

test("The first player to three game points wins the game", async () => {
  const h = await hand(HANDS, { P1: 2, P2: 2 });
  for (const [lead, follow] of [
    ["Ah", "3h"],
    ["Kh", "4h"],
    ["Qh", "5h"],
    ["Jh", "6h"],
    ["2c", "As"],
  ]) {
    assert.ok(await h.play("P2", lead));
    assert.ok(await h.play("P1", follow));
  }
  assert.deepEqual(h.rs.scores, { P1: 2, P2: 3 });
  assert.equal(h.state.winner, "P2");
});
