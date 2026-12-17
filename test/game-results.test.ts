import { test } from "node:test";
import assert from "node:assert/strict";
import {
  recordResult,
  tallyResults,
  type GameResult,
} from "../frontend/src/session/gameResults.js";
import type { RecentGameEntry } from "../frontend/src/session/gameSession.js";

const entry = (gameId: string, lastPlayerId = "P1"): RecentGameEntry => ({
  gameId,
  rulesId: "durak",
  lastPlayerId,
  lastJoinedAt: 0,
});

const seats = [{ seatId: "P1" }, { seatId: "P2" }];

test("a finished game is recorded once, with the viewer's result", () => {
  const view = {
    gameId: "local-a",
    winner: "P2",
    outcome: { kind: "won" as const, winners: ["P2"] },
    seats,
  };
  const once = recordResult([], entry("local-a"), view, 10);
  assert.deepEqual(once, [
    {
      gameId: "local-a",
      rulesId: "durak",
      where: "device",
      result: "loss",
      at: 10,
    },
  ]);
  assert.equal(recordResult(once, entry("local-a"), view, 20), once);
});

test("a game still on, or one whose result names no seat, is not recorded", () => {
  const playing = { gameId: "g", winner: null, outcome: null, seats };
  assert.deepEqual(recordResult([], entry("g"), playing, 1), []);
  const team = { gameId: "g", winner: "Team A", outcome: null, seats };
  assert.deepEqual(recordResult([], entry("g"), team, 1), []);
  const won = { gameId: "g", winner: "P1", seats };
  assert.deepEqual(recordResult([], entry("g", "P9"), won, 1), []);
});

test("a partner's win and a tie count for the viewer", () => {
  const partners = {
    gameId: "online-1",
    winner: "NS",
    outcome: { kind: "won" as const, winners: ["N", "S"] },
    seats: [{ seatId: "N" }, { seatId: "E" }, { seatId: "S" }, { seatId: "W" }],
  };
  assert.equal(
    recordResult([], entry("online-1", "S"), partners, 1)[0]?.result,
    "win"
  );
  const tie = { gameId: "g", winner: "Tie at 12", seats };
  assert.equal(recordResult([], entry("g"), tie, 1)[0]?.result, "tie");
});

test("results tally in all, by place and by game", () => {
  const result = (
    rulesId: string,
    where: GameResult["where"],
    outcome: GameResult["result"]
  ): GameResult => ({ gameId: "x", rulesId, where, result: outcome, at: 0 });
  const tally = tallyResults([
    result("durak", "device", "win"),
    result("durak", "online", "loss"),
    result("bridge", "device", "tie"),
  ]);
  assert.deepEqual(tally.all, { win: 1, loss: 1, tie: 1 });
  assert.deepEqual(tally.device, { win: 1, loss: 0, tie: 1 });
  assert.deepEqual(tally.online, { win: 0, loss: 1, tie: 0 });
  assert.deepEqual(
    [...tally.byGame].map(([id, t]) => [id, t.win + t.loss + t.tie]),
    [
      ["durak", 2],
      ["bridge", 1],
    ]
  );
});
