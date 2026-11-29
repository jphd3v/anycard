import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameLogEntry } from "../shared/schemas.js";
import { createMemoryConnection } from "../frontend/src/connection/memoryConnection.js";
import {
  createGameLog,
  groupLogByTurn,
  type GameLogState,
} from "../frontend/src/session/gameLog.js";

const at = (seconds: number) => new Date(seconds * 1000).toISOString();

function gameEntry(
  index: number,
  turnNumber: number,
  seconds?: number
): GameLogEntry {
  return {
    index,
    turnNumber,
    kind: "move",
    message: `move ${index}`,
    actorId: "P1",
    ...(seconds === undefined ? {} : { timestamp: at(seconds) }),
  };
}

function harness() {
  const requests: string[] = [];
  const connection = createMemoryConnection((name) => {
    requests.push(name);
    return {
      ok: true,
      gameId: "g1",
      generatedAt: at(100),
      entries: [gameEntry(0, 1, 10)],
    };
  });
  let state: GameLogState = { gameLog: [], visible: false, failed: false };
  const store = {
    get: () => state,
    update: (patch: Partial<GameLogState>) => {
      state = { ...state, ...patch };
    },
  };
  return { store, requests, log: createGameLog({ connection, store }) };
}

test("opening fetches the log once, then shows the panel", async () => {
  const { store, requests, log } = harness();

  await log.open("g1");

  assert.deepEqual(requests, ["game:get-log"]);
  assert.equal(store.get().gameLog.length, 1);
  assert.equal(store.get().visible, true);
});

test("a log that can't be fetched still opens, saying so", async () => {
  const connection = createMemoryConnection(() => ({
    ok: false,
    message: "Game not found",
  }));
  let state: GameLogState = { gameLog: [], visible: false, failed: false };
  const log = createGameLog({
    connection,
    store: {
      get: () => state,
      update: (patch) => {
        state = { ...state, ...patch };
      },
    },
  });

  await log.open("g1");

  assert.equal(state.visible, true);
  assert.equal(state.failed, true);
});

test("clearing forgets the log", async () => {
  const { store, log } = harness();
  await log.open("g1");

  log.clear();
  assert.deepEqual(store.get().gameLog, []);
});

test("entries group by turn in log order", () => {
  const turns = groupLogByTurn([
    gameEntry(1, 2, 30),
    gameEntry(0, 2, 10),
    gameEntry(2, 3, 50),
  ]);

  assert.deepEqual(
    turns.map((turn) => ({
      turn: turn.turnNumber,
      player: turn.playerId,
      entries: turn.entries.map((entry) => entry.index),
    })),
    [
      { turn: 2, player: "P1", entries: [0, 1] },
      { turn: 3, player: "P1", entries: [2] },
    ]
  );
});
