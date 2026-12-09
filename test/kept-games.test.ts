import { test } from "node:test";
import assert from "node:assert/strict";
import type { SavedGame } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";
const state = await import("../backend/src/state.js");
const tables = await import("../backend/src/session/tables.js");
const pipeline = await import("../backend/src/session/intent-pipeline.js");
const ruleEngine = await import("../backend/src/rule-engine.js");
const viewIds = await import("../backend/src/view-ids.js");
const { savedGameOf } = await import("../backend/src/session/saved-games.js");
const { keepGames } = await import("../backend/src/session/kept-games.js");

/**
 * Keeping games (docs/adr/0006), whatever the store: every change is
 * written, a record this version can't read is left alone, and one that
 * replays only in part is kept in full before anything shorter is written.
 */

function memoryStore() {
  const puts: SavedGame[] = [];
  const kept: { gameId: string; record: unknown }[] = [];
  return {
    puts,
    kept,
    put: async (save: SavedGame) => {
      puts.push(structuredClone(save));
    },
    keep: async (gameId: string, record: unknown) => {
      kept.push({ gameId, record: structuredClone(record) });
    },
  };
}

async function playOneMove(gameId: string): Promise<void> {
  const game = state.projectState(gameId)!;
  const seat = game.currentPlayer!;
  const move = ruleEngine
    .legalIntentsForPlayer(game, state.getEvents(gameId), seat)
    .find((intent) => intent.type === "move");
  assert.ok(move);
  const played = await pipeline.submitIntent(
    viewIds.toViewIntent(move, state.getViewSalt(gameId), seat)
  );
  assert.ok(played.ok);
}

/** A briscola game with the deal and one card played. */
async function playedGame(seed: string): Promise<string> {
  const created = tables.createTable("briscola", seed);
  assert.ok(created.ok);
  const dealt = await pipeline.submitIntent({
    type: "action",
    gameId: created.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(dealt.ok);
  await playOneMove(created.gameId);
  return created.gameId;
}

/** The record with one move the rules refuse appended, under a new id. */
function withRefusedMove(save: SavedGame, gameId: string): SavedGame {
  return {
    ...save,
    gameId,
    moves: [
      ...save.moves,
      { type: "action", playerId: "P1", action: "no-such-action" },
    ],
  };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("every change of a game is written, the latest last", async () => {
  const store = memoryStore();
  const keeper = keepGames(store);
  try {
    const gameId = await playedGame("KEPT-WRITES");
    await flush();
    const mine = store.puts.filter((save) => save.gameId === gameId);
    assert.ok(mine.length > 0);
    assert.deepEqual(mine.at(-1), {
      ...savedGameOf(gameId)!,
      savedAt: mine.at(-1)!.savedAt,
    });
    assert.equal(mine.at(-1)!.moves.length, 2, "the deal and the card");
  } finally {
    keeper.stop();
  }
});

test("a restored game is the game that was saved, and restoring writes nothing", async () => {
  const gameId = await playedGame("KEPT-RESTORE");
  const save = { ...savedGameOf(gameId)!, gameId: "kept-restored" };
  const store = memoryStore();
  const keeper = keepGames(store);
  try {
    const outcome = await keeper.restore(save);
    await flush();
    assert.deepEqual(outcome, {
      ok: true,
      gameId: "kept-restored",
      applied: 2,
      total: 2,
    });
    assert.deepEqual(
      state.projectState("kept-restored")!.piles,
      state.projectState(gameId)!.piles
    );
    assert.deepEqual(store.puts, []);
  } finally {
    keeper.stop();
  }
});

test("a record from a newer version, or one that can't be read, is left alone", async () => {
  const store = memoryStore();
  const keeper = keepGames(store);
  try {
    assert.deepEqual(await keeper.restore({ format: 99, gameId: "future" }), {
      ok: false,
      reason: "newer-format",
    });
    assert.deepEqual(await keeper.restore({ gameId: "garbled" }), {
      ok: false,
      reason: "unreadable",
    });
    assert.equal(state.projectState("future"), null);
    assert.deepEqual(store.puts, []);
    assert.deepEqual(store.kept, []);
  } finally {
    keeper.stop();
  }
});

test("a game that replays only in part is kept in full before the shorter game is written", async () => {
  const played = savedGameOf(await playedGame("KEPT-PARTIAL"))!;
  const full = withRefusedMove(played, "kept-partial");
  const store = memoryStore();
  const order: string[] = [];
  const keeper = keepGames({
    put: async (save) => {
      if (save.gameId === full.gameId) order.push(`put ${save.moves.length}`);
      await store.put(save);
    },
    keep: async (gameId, record) => {
      order.push("keep");
      await store.keep(gameId, record);
    },
  });
  try {
    const outcome = await keeper.restore(full);
    assert.deepEqual(outcome, {
      ok: true,
      gameId: full.gameId,
      applied: 2,
      total: 3,
    });
    await flush();
    assert.deepEqual(order, ["keep", "put 2"], "nothing is written mid-replay");
    assert.deepEqual(store.kept, [{ gameId: full.gameId, record: full }]);

    await playOneMove(full.gameId);
    await flush();
    assert.deepEqual(store.kept.length, 1, "the kept record is never replaced");
    assert.equal(
      store.puts.filter((save) => save.gameId === full.gameId).at(-1)?.moves
        .length,
      3
    );
  } finally {
    keeper.stop();
  }
});

test("a game whose full record can't be kept stays out of memory, so it is never written shorter", async () => {
  const played = savedGameOf(await playedGame("KEPT-CANNOT"))!;
  const full = withRefusedMove(played, "kept-cannot");
  const store = memoryStore();
  const restored: string[] = [];
  const keeper = keepGames({
    put: store.put,
    keep: async () => {
      throw new Error("the database is away");
    },
  });
  try {
    const outcome = await keeper.restore(full, (save) =>
      restored.push(save.gameId)
    );
    await flush();
    assert.equal(outcome.ok, false);
    assert.equal(!outcome.ok && outcome.reason, "failed");
    assert.deepEqual(restored, []);
    assert.equal(state.projectState(full.gameId), null);
    assert.deepEqual(store.puts, []);
  } finally {
    keeper.stop();
  }
});

test("a failed write is reported and the next change writes again", async () => {
  const failures: string[] = [];
  let failing = true;
  const store = memoryStore();
  const keeper = keepGames(
    {
      put: async (save) => {
        if (failing) throw new Error("offline");
        await store.put(save);
      },
      keep: store.keep,
    },
    { onSaveFailed: (gameId) => failures.push(gameId) }
  );
  try {
    const gameId = await playedGame("KEPT-FAILS");
    await flush();
    assert.ok(failures.includes(gameId));
    failing = false;
    await playOneMove(gameId);
    await flush();
    assert.equal(
      store.puts.filter((save) => save.gameId === gameId).at(-1)?.moves.length,
      3
    );
  } finally {
    keeper.stop();
  }
});

test("a game closed while it is being written keeps the moves made during the write", async () => {
  const store = memoryStore();
  let release = () => {};
  let holding = false;
  const keeper = keepGames({
    put: async (save) => {
      if (holding) {
        await new Promise<void>((resolve) => (release = resolve));
      }
      await store.put(save);
    },
    keep: store.keep,
  });
  try {
    const gameId = await playedGame("KEPT-CLOSED-MID-WRITE");
    await flush();
    holding = true;
    await playOneMove(gameId);
    holding = false;
    // A move during the slow write, then the game leaves memory (eviction).
    await playOneMove(gameId);
    state.closeGame(gameId);
    release();
    await flush();
    assert.equal(
      store.puts.filter((save) => save.gameId === gameId).at(-1)?.moves.length,
      4,
      "the deal and three cards"
    );
  } finally {
    keeper.stop();
  }
});
