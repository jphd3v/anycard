import { test } from "node:test";
import assert from "node:assert/strict";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const state = await import("../backend/src/state.js");
const tables = await import("../backend/src/session/tables.js");
const presence = await import("../backend/src/session/presence.js");

// Tests: makeRoomForGame in backend/src/session/tables.ts

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function create(seed: string): string {
  const created = tables.createTable("crazy-eights", seed);
  assert.ok(created.ok, "the table was created");
  return created.gameId;
}

test("at the limit a new game closes the game left alone longest, never one somebody is at", async () => {
  for (const gameId of state.getAllGameIds()) state.closeGame(gameId);
  state.configureGameStore({ maxActiveGames: 3 });
  try {
    const watched = create("EVICT-1");
    presence.enter("evict-ann", { gameId: watched, playerId: "P1" });
    await pause(5);
    const oldest = create("EVICT-2");
    await pause(5);
    const newer = create("EVICT-3");

    const added = create("EVICT-4");

    assert.equal(state.projectState(oldest), null, "the idle game closed");
    for (const gameId of [watched, newer, added]) {
      assert.ok(state.projectState(gameId), `${gameId} is still open`);
    }
  } finally {
    presence.leave("evict-ann");
    state.configureGameStore({ maxActiveGames: 100 });
  }
});

test("at the limit with somebody at every game, a new game is refused", () => {
  for (const gameId of state.getAllGameIds()) state.closeGame(gameId);
  state.configureGameStore({ maxActiveGames: 1 });
  try {
    const watched = create("EVICT-5");
    presence.enter("evict-bob", { gameId: watched, playerId: "P1" });
    const refused = tables.createTable("crazy-eights", "EVICT-6");
    assert.equal(refused.ok, false);
    assert.ok(state.projectState(watched));
  } finally {
    presence.leave("evict-bob");
    state.configureGameStore({ maxActiveGames: 100 });
  }
});
