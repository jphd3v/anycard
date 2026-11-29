import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";

// Session modules read configuration on import; keep Supabase off.
process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const state = await import("../backend/src/state.js");
const tables = await import("../backend/src/session/tables.js");
const presence = await import("../backend/src/session/presence.js");
const pipeline = await import("../backend/src/session/intent-pipeline.js");
const sessionNotifier = await import("../backend/src/session/notifier.js");
const tableActions = await import("../backend/src/session/table-actions.js");
const restarts: string[] = [];
sessionNotifier.setSessionNotifier({
  stateChanged: () => {},
  gameRestarted: (gameId) => restarts.push(gameId),
  engineWarning: () => {},
  workFailed: () => {},
  status: () => {},
});

let gameCount = 0;
function newGame(): string {
  gameCount += 1;
  const created = tables.createTable(
    "crazy-eights",
    `ROOM-ACTIONS-${gameCount}`
  );
  assert.ok(created.ok);
  return created.gameId;
}

function seat(connectionId: string, gameId: string, seatId: string) {
  presence.enter(connectionId, { gameId, playerId: seatId });
}

function authorize(connectionId: string, intent: ClientIntent) {
  const game = state.projectState(intent.gameId);
  assert.ok(game);
  return tableActions.intentAuthorizer(connectionId)(game, intent);
}

const draw = (gameId: string, playerId: string): ClientIntent => ({
  type: "action",
  gameId,
  playerId,
  action: "draw",
});

const startGame = (gameId: string, playerId: string): ClientIntent => ({
  type: "action",
  gameId,
  playerId,
  action: "start-game",
});

test("a player acts only for their own seat", () => {
  const gameId = newGame();
  seat("p1", gameId, "P1");

  assert.ok(authorize("p1", draw(gameId, "P1")).ok);
  assert.deepEqual(authorize("p1", draw(gameId, "P2")), {
    ok: false,
    message: { key: "Not allowed to act for this seat" },
  });
  assert.deepEqual(authorize("stranger", draw(gameId, "P1")), {
    ok: false,
    message: { key: "You aren't at this table." },
    code: "not-joined",
  });
});

test("nobody acts for a backend-AI seat, and players act only for their own", () => {
  const gameId = newGame();
  seat("p1", gameId, "P1");
  seat("p2", gameId, "P2");
  assert.ok(state.setSeatBot(gameId, "P1", true));

  assert.deepEqual(authorize("p1", draw(gameId, "P1")), {
    ok: false,
    message: { key: "A bot is playing this seat." },
  });
  assert.deepEqual(authorize("p1", draw(gameId, "P2")), {
    ok: false,
    message: { key: "Not allowed to act for this seat" },
  });
  assert.ok(authorize("p2", draw(gameId, "P2")).ok);
});

test("someone only watching a game's seats can neither move nor start", () => {
  const gameId = newGame();
  presence.watch("watcher", gameId);

  const notJoined = {
    ok: false,
    message: { key: "You aren't at this table." },
    code: "not-joined",
  };
  assert.deepEqual(authorize("watcher", draw(gameId, "P1")), notJoined);
  assert.deepEqual(authorize("watcher", startGame(gameId, "P1")), notJoined);
});

test("anyone seated in the game may restart it", () => {
  const gameId = newGame();
  seat("p1", gameId, "P1");
  seat("p2", gameId, "P2");

  assert.deepEqual(tableActions.authorizeRestart("p1", gameId), { ok: true });
  assert.deepEqual(tableActions.authorizeRestart("p2", gameId), { ok: true });
});

test("someone only watching a game's seats cannot restart it", async () => {
  const gameId = newGame();
  presence.watch("watcher", gameId);

  assert.deepEqual(tableActions.authorizeRestart("watcher", gameId), {
    ok: false,
    message: { key: "You aren't at this table." },
    code: "not-joined",
  });
});

test("a restart clears the log and tells viewers once", async () => {
  const gameId = newGame();
  assert.ok((await pipeline.submitIntent(startGame(gameId, "P1"))).ok);
  assert.ok(state.getEvents(gameId).length > 0);
  restarts.length = 0;

  assert.equal(await pipeline.resetGame(gameId), true);

  assert.equal(state.getEvents(gameId).length, 0);
  assert.deepEqual(restarts, [gameId]);
});
