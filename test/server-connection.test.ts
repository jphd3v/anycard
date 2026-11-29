import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryConnection } from "../frontend/src/connection/memoryConnection.js";
import type { ServerEvent } from "../frontend/src/connection/serverConnection.js";
import { routeGameEvents } from "../frontend/src/session/gameEvents.js";
import { reactionToGameError } from "../frontend/src/session/gameSession.js";

const view = {
  gameId: "g1",
  rulesId: "durak",
  gameName: "Durak",
  stateVersion: 3,
  piles: [],
  winner: null,
  currentPlayer: "P1",
  actions: { rows: 0, cols: 0, cells: [] },
  scoreboards: [],
};

function record(connection: ReturnType<typeof createMemoryConnection>) {
  const events: ServerEvent[] = [];
  connection.subscribe((event) => events.push(event));
  return events;
}

test("malformed server payloads are rejected at the seam", () => {
  const connection = createMemoryConnection();
  const events = record(connection);

  assert.equal(connection.deliver("game:state", { gameId: "g1" }), false);
  assert.equal(connection.deliver("game:state", "not a view"), false);
  assert.equal(
    connection.deliver("game:seats", { gameId: 7, seats: [] }),
    false
  );
  assert.equal(
    connection.deliver("game:status", {
      message: "hi",
      tone: "loud",
      source: "app",
    }),
    false
  );
  assert.equal(connection.deliver("game:validation", { reason: "no" }), false);
  assert.equal(connection.deliver("game:unknown", {}), false);
  assert.deepEqual(events, []);
});

test("a malformed game error still arrives, as a generic error", () => {
  const connection = createMemoryConnection();
  const events = record(connection);

  assert.equal(connection.deliver("game:error", { code: 42 }), true);
  assert.deepEqual(events, [
    { name: "game:error", payload: { message: "Unexpected server error" } },
  ]);
});

test("state payloads pass the envelope check unchanged", () => {
  const connection = createMemoryConnection();
  const events = record(connection);
  const payload = { ...view, legalIntents: [] };

  assert.equal(connection.deliver("game:state", payload), true);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.payload, payload);
});

test("malformed acks reject the request", async () => {
  const connection = createMemoryConnection((name) =>
    name === "game:get-log" ? { ok: true, entries: "nope" } : undefined
  );

  await assert.rejects(connection.request("game:get-log", { gameId: "g1" }), {
    message: "Invalid response while fetching game log",
  });
});

function routeInto(connection: ReturnType<typeof createMemoryConnection>) {
  const calls: string[] = [];
  const unsubscribe = routeGameEvents(connection, {
    onState: (v) => calls.push(`state ${v.gameId}`),
    onStatus: (s) => calls.push(`status ${s.tone} ${s.message}`),
    onSeats: (s) => calls.push(`seats ${s.gameId}`),
    onEvaluationComplete: () => calls.push("evaluated"),
    onGameStartSuccess: (g) => calls.push(`started ${g.gameId}`),
    onGameEnded: () => calls.push("ended"),
    onGameError: (e) =>
      calls.push(`error ${reactionToGameError(e.code)} ${e.message}`),
    rollback: () => calls.push("rollback"),
  });
  return { calls, unsubscribe };
}

test("game errors reach the game session by code, then roll back the optimistic move", () => {
  const connection = createMemoryConnection();
  const { calls } = routeInto(connection);

  connection.deliver("game:error", {
    message: "Game not found",
    source: "app",
    code: "game-not-found",
  });
  connection.deliver("game:error", { message: "Token refresh too frequent" });

  assert.deepEqual(calls, [
    "error leave-missing-game Game not found",
    "rollback",
    "evaluated",
    "evaluated",
  ]);
});

test("a rejected intent shows the reason and rolls back; a state payload completes the evaluation", () => {
  const connection = createMemoryConnection();
  const { calls, unsubscribe } = routeInto(connection);

  connection.deliver("game:validation", {
    valid: false,
    reason: "Not your turn",
    nextPlayer: null,
    source: "engine",
  });
  connection.deliver("game:invalid", { reason: "Not your turn" });
  connection.deliver("game:state", view);
  unsubscribe();
  connection.deliver("game:ended");

  assert.deepEqual(calls, [
    "status error Not your turn",
    "rollback",
    "evaluated",
    "rollback",
    "evaluated",
    "state g1",
    "evaluated",
  ]);
});
