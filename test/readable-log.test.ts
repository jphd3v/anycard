import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameLogEntry } from "../shared/schemas.js";
import { phrase } from "../shared/phrase.js";
import { readableLog } from "../frontend/src/session/readableLog.js";

const naming = {
  seat: (id: string) =>
    ({ N: "North", S: "South", E: "East", W: "West" })[id] ?? id,
  pile: (id: string) =>
    ({ deck: "the stock", trick: "the table", "N-hand": "North's hand" })[id] ??
    `${id}?`,
  ownerOf: (id: string) => (id.endsWith("-hand") ? id[0] : null),
};

let index = 0;
const entry = (fields: Partial<GameLogEntry>): GameLogEntry => ({
  index: index++,
  turnNumber: 1,
  kind: "move",
  message: "technical",
  ...fields,
});
const dealt = (to: string, cards?: string) =>
  entry({
    actorId: null,
    move: { from: "deck", to, count: 1, ...(cards ? { cards } : {}) },
  });

test("the log reads as a record: one line for the deal, then who did what", () => {
  const lines = readableLog(
    [
      entry({
        kind: "setup",
        turnNumber: 0,
        message: phrase("Game started: {game}.", { game: "X" }),
      }),
      ...["N", "E", "S", "W", "N", "E", "S", "W"].map((seat) =>
        dealt(`${seat}-hand`, seat === "S" ? "Q♦" : undefined)
      ),
      dealt("trick", "7♣"),
      entry({
        kind: "turn",
        message: phrase("{player}'s turn.", { player: "North" }),
      }),
      entry({
        kind: "action",
        actorId: "N",
        actionId: "start-game",
        message: "Deal",
      }),
      entry({
        kind: "action",
        actorId: "E",
        actionId: "knock",
        message: "knock",
      }),
      entry({
        kind: "action",
        actorId: "E",
        actionId: "pass",
        message: "Pass",
      }),
      entry({
        actorId: "N",
        move: { from: "N-hand", to: "trick", count: 1, cards: "A♠" },
      }),
      entry({ actorId: "E", move: { from: "deck", to: "E-hand", count: 1 } }),
      // A trick collected face down into another seat's pile says nothing.
      entry({ actorId: null, move: { from: "trick", to: "W-hand", count: 4 } }),
      entry({ kind: "recap", message: "North won the trick." }),
      entry({
        kind: "winner",
        message: phrase("Winner: {player}.", { player: "North" }),
      }),
    ],
    naming
  );

  assert.deepEqual(lines, [
    { text: "Dealt 2 cards to each player.", milestone: false },
    { text: "7♣ went to the table.", milestone: false },
    { text: "East: Pass", milestone: false },
    { text: "North played A♠ on the table.", milestone: false },
    { text: "East drew a card from the stock.", milestone: false },
    { text: "North won the trick.", milestone: false },
    { text: "Winner: North.", milestone: true },
  ]);
});
