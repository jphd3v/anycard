import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameEvent, GameState } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";
const state = await import("../backend/src/state.js");
// Finished games are trimmed on the next sweep.
state.configureGameStore({ finishedGameTtlMs: -1 });
const tables = await import("../backend/src/session/tables.js");
const presence = await import("../backend/src/session/presence.js");
const { savedGameOf } = await import("../backend/src/session/saved-games.js");

function newGame(): string {
  const created = tables.createTable("crazy-eights", "RECORD-1");
  assert.ok(created.ok);
  return created.gameId;
}

let nextEventId = 1;
function append(
  gameId: string,
  event:
    | { type: "set-current-player"; player: string | null }
    | { type: "set-winner"; winner: string | null }
): void {
  state.appendEvent(gameId, {
    id: nextEventId++,
    gameId,
    playerId: null,
    ...event,
  } as GameEvent);
}

/** A game the server brought back from its saves. */
function restoredGame(): string {
  const gameId = newGame();
  tables.noteGameRestored(gameId);
  return gameId;
}

test("turn number counts every hand-over in the log, however often it is read", () => {
  const gameId = newGame();
  assert.equal(state.getHumanTurnNumber(gameId), 0);

  append(gameId, { type: "set-current-player", player: "P1" });
  assert.equal(state.getHumanTurnNumber(gameId), 1);
  append(gameId, { type: "set-current-player", player: "P2" });
  append(gameId, { type: "set-current-player", player: "P1" });
  assert.equal(state.getHumanTurnNumber(gameId), 3);

  append(gameId, { type: "set-current-player", player: "P1" });
  append(gameId, { type: "set-current-player", player: null });
  append(gameId, { type: "set-current-player", player: "P2" });
  assert.equal(state.getHumanTurnNumber(gameId), 4);
});

test("the projection is shared until the game changes, and read-only", () => {
  const gameId = newGame();
  const first = state.projectState(gameId)!;
  assert.equal(state.projectState(gameId), first);
  assert.throws(() => {
    (first as { currentPlayer: string | null }).currentPlayer = "P2";
  }, TypeError);
  assert.throws(() => {
    (first.players as GameState["players"]).push(first.players[0]);
  }, TypeError);

  append(gameId, { type: "set-current-player", player: "P2" });
  const afterEvent = state.projectState(gameId)!;
  assert.notEqual(afterEvent, first);
  assert.equal(afterEvent.currentPlayer, "P2");
  assert.equal(first.currentPlayer, null);

  assert.ok(state.setSeatBot(gameId, "P2", true));
  const afterSeat = state.projectState(gameId)!;
  assert.notEqual(afterSeat, afterEvent);
  assert.equal(afterSeat.players.find((p) => p.id === "P2")?.bot, true);
  assert.notEqual(afterEvent.players.find((p) => p.id === "P2")?.bot, true);

  state.resetGame(gameId);
  const afterReset = state.projectState(gameId)!;
  assert.notEqual(afterReset, afterSeat);
  assert.equal(afterReset.currentPlayer, null);
});

function assertForgotten(gameId: string): void {
  assert.equal(state.projectState(gameId), null);
  assert.deepEqual(state.getEvents(gameId), []);
  assert.equal(state.getGameHistory(gameId), null);
  assert.equal(state.getHumanTurnNumber(gameId), 0);
  assert.equal(state.isGameFinished(gameId), false);
  assert.throws(() => state.getViewSalt(gameId));
  assert.ok(!state.getAllGameIds().includes(gameId));
  assert.equal(tables.getGameSummary(gameId), null);
  assert.equal(tables.getPersistenceSummary(gameId), undefined);
}

function populate(gameId: string, connectionId: string): void {
  append(gameId, { type: "set-current-player", player: "P1" });
  state.getHumanTurnNumber(gameId);
  presence.enter(connectionId, { gameId, playerId: "P1" });
}

test("changing who runs a seat reuses the folded state", () => {
  const gameId = newGame();
  append(gameId, { type: "set-current-player", player: "P1" });
  const before = state.projectState(gameId)!;

  assert.ok(state.setSeatBot(gameId, "P2", true));
  const after = state.projectState(gameId)!;

  assert.equal(after.players.find((p) => p.id === "P2")?.bot, true);
  assert.equal(after.cards, before.cards);
  assert.equal(after.piles, before.piles);
  assert.equal(state.getGameHistory(gameId)!.events.length, 1);
});

test("a save keeps backend-AI seats", () => {
  const gameId = newGame();
  assert.ok(state.setSeatBot(gameId, "P1", true));

  assert.deepEqual(savedGameOf(gameId)?.bots, ["P1"]);
});

test("closing a game clears every per-game cache and signals once", () => {
  const gameId = restoredGame();
  populate(gameId, "closing-conn");
  const closed: string[] = [];
  tables.onTableClosed((id) => closed.push(id));

  assert.equal(tables.closeTable(gameId), true);

  assert.deepEqual(closed, [gameId]);
  assert.equal(presence.getConnection("closing-conn"), undefined);
  assertForgotten(gameId);
  assert.equal(tables.closeTable(gameId), false);
});

test("trimming a finished game clears every per-game cache", () => {
  const gameId = restoredGame();
  populate(gameId, "trim-conn");
  append(gameId, { type: "set-winner", winner: "P1" });
  assert.equal(state.isGameFinished(gameId), true);
  const closed: string[] = [];
  tables.onTableClosed((id) => closed.push(id));

  state.trimFinishedGamesNow();

  assert.deepEqual(closed, [gameId]);
  assert.equal(presence.getConnection("trim-conn"), undefined);
  assertForgotten(gameId);
});
