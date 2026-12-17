import { test } from "node:test";
import assert from "node:assert/strict";
import {
  openGames,
  canRemove,
  listMyGames,
  progressOf,
} from "../frontend/src/session/myGames.js";
import type { RecentGameEntry } from "../frontend/src/session/gameSession.js";
import type { ActiveGameSummary } from "../shared/schemas.js";

const entry = (
  gameId: string,
  lastJoinedAt: number,
  progress?: RecentGameEntry["progress"]
): RecentGameEntry => ({
  gameId,
  rulesId: "durak",
  lastPlayerId: "P1",
  lastJoinedAt,
  ...(progress ? { progress } : {}),
});

const onlineGame = (
  gameId: string,
  rest: Partial<ActiveGameSummary>
): ActiveGameSummary => ({
  gameId,
  rulesId: "durak",
  numSeats: 2,
  numOccupiedSeats: 2,
  hasWinner: false,
  status: "playing",
  currentPlayer: "P1",
  ...rest,
});

test("games on this device read their state from the last view", () => {
  const games = listMyGames(
    [
      entry("local-a", 1, { turn: "you", finished: false, at: 5 }),
      entry("local-b", 2, { turn: "them", finished: false, at: 3 }),
      entry("local-c", 9, { turn: "them", finished: true, at: 10 }),
      entry("local-d", 4),
    ],
    null
  );
  assert.deepEqual(
    games.map((game) => [game.gameId, game.where, game.state]),
    [
      ["local-c", "device", "finished"],
      ["local-a", "device", "your-turn"],
      ["local-d", "device", "your-turn"],
      ["local-b", "device", "their-turn"],
    ]
  );
});

test("online games take their state from the server's games", () => {
  const games = listMyGames(
    [
      entry("mine", 5),
      entry("theirs", 4),
      entry("waiting", 3),
      entry("gone", 2),
      entry("ended", 1),
    ],
    [
      onlineGame("mine", {}),
      onlineGame("theirs", { currentPlayer: "P2" }),
      onlineGame("waiting", {
        status: "waiting",
        numSeats: 4,
        numOccupiedSeats: 1,
        currentPlayer: null,
      }),
      onlineGame("ended", { status: "finished", hasWinner: true }),
    ]
  );
  assert.deepEqual(
    games.map((game) => [game.gameId, game.state, game.waitingFor]),
    [
      ["mine", "your-turn", 0],
      ["theirs", "their-turn", 0],
      ["waiting", "waiting", 3],
      ["gone", "unavailable", 0],
      ["ended", "finished", 0],
    ]
  );
  assert.ok(games.every((game) => game.where === "online"));
});

test("an online game seen finished stays finished once the server drops it", () => {
  const [game] = listMyGames(
    [entry("old", 1, { turn: "them", finished: true, at: 2 })],
    []
  );
  assert.equal(game?.state, "finished");
});

test("offline, online games are not available", () => {
  const [game] = listMyGames([entry("online-1", 1)], null);
  assert.equal(game?.state, "unavailable");
});

test("Your games lists the games that can still be played, newest first", () => {
  const games = listMyGames(
    [
      entry("local-done", 9, { turn: "you", finished: true, at: 9 }),
      entry("gone", 8),
      entry("local-next", 7),
      entry("local-older", 6),
    ],
    []
  );
  assert.deepEqual(
    openGames(games).map((game) => game.gameId),
    ["local-next", "local-older"]
  );
  assert.deepEqual(openGames(games.slice(0, 2)), []);
});

test("progress compares the turn with the viewer's seat", () => {
  assert.deepEqual(progressOf({ currentPlayer: "P1", winner: null }, "P1"), {
    turn: "you",
    finished: false,
  });
  assert.deepEqual(progressOf({ currentPlayer: "P2", winner: "P2" }, "P1"), {
    turn: "them",
    finished: true,
  });
});

test("games on this device can always be removed, online ones only once out of play", () => {
  const games = listMyGames(
    [
      entry("local-a", 4, { turn: "you", finished: false, at: 4 }),
      entry("playing", 3),
      entry("waiting", 2),
      entry("done", 1, { turn: "them", finished: true, at: 1 }),
      entry("gone", 0),
    ],
    [
      onlineGame("playing", {}),
      onlineGame("waiting", { status: "waiting", numOccupiedSeats: 1 }),
      onlineGame("done", { status: "finished" }),
    ]
  );
  assert.deepEqual(
    games.filter(canRemove).map((game) => game.gameId),
    ["local-a", "done", "gone"]
  );
});
