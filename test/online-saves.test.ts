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
const { startOnlineSaves } =
  await import("../backend/src/persistence/online-saves.js");
const seating = await import("../backend/src/session/seating.js");
const holders = await import("../backend/src/session/seat-holders.js");
type SavedMember = { seatId: string; userId: string; name: string };

/**
 * The server restores the games it kept and saves family members beside
 * them. How games are kept is session/kept-games.ts, tested in kept-games.test.ts.
 */

function memoryStore(
  records: { id: string; save: unknown; members?: SavedMember[] }[] = []
) {
  const puts: SavedGame[] = [];
  const kept: unknown[] = [];
  const members = new Map<string, SavedMember[]>();
  return {
    puts,
    kept,
    members,
    store: {
      listUnfinished: async () => records,
      put: async (save: SavedGame, seated: SavedMember[]) => {
        puts.push(save);
        members.set(save.gameId, seated);
      },
      keep: async (_gameId: string, record: unknown) => {
        kept.push(structuredClone(record));
      },
    },
  };
}

/** A briscola game with the deal and one card played. */
async function playedGame(): Promise<string> {
  const created = tables.createTable("briscola", "ONLINE-SAVES");
  assert.ok(created.ok);
  const { gameId } = created;
  const dealt = await pipeline.submitIntent({
    type: "action",
    gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(dealt.ok);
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
  return gameId;
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("saved games come back on start; one this version can't read stays", async () => {
  const gameId = await playedGame();
  const save = { ...savedGameOf(gameId)!, gameId: "restored-online-game" };
  const { store, puts } = memoryStore([
    { id: save.gameId, save },
    { id: "from-the-future", save: { format: 99 } },
  ]);
  const restored: string[] = [];

  const stop = await startOnlineSaves(store, {
    onRestored: (id) => restored.push(id),
  });
  stop();

  assert.deepEqual(restored, ["restored-online-game"]);
  assert.deepEqual(
    state.projectState("restored-online-game")!.piles,
    state.projectState(gameId)!.piles
  );
  assert.equal(state.projectState("from-the-future"), null);
  assert.deepEqual(puts, [], "restoring writes nothing back");
});

test("family members are saved with the game in the seats they hold; guests are not", async () => {
  const { store, members } = memoryStore();
  const stop = await startOnlineSaves(store);
  try {
    const created = tables.createTable("briscola", "MEMBERS");
    assert.ok(created.ok);
    const { gameId } = created;
    assert.ok(
      seating.takeSeat("anna-tab", {
        gameId,
        seatId: "P2",
        identity: { userId: "user-anna", userName: "Anna", guestId: null },
      }).ok
    );
    assert.ok(
      seating.takeSeat("guest-tab", {
        gameId,
        seatId: "P1",
        identity: { userId: null, guestId: "guest-1234" },
      }).ok
    );
    await flush();
    assert.deepEqual(members.get(gameId), [
      { seatId: "P2", userId: "user-anna", name: "Anna" },
    ]);
  } finally {
    stop();
  }
});

test("a restored game gives members their seats back, away until they connect", async () => {
  const gameId = await playedGame();
  const save = { ...savedGameOf(gameId)!, gameId: "restored-with-members" };
  const { store } = memoryStore([
    {
      id: save.gameId,
      save,
      members: [{ seatId: "P1", userId: "user-anna", name: "Anna" }],
    },
  ]);
  const stop = await startOnlineSaves(store);
  stop();

  assert.equal(holders.holderOf(save.gameId, "P1")?.name, "Anna");
  const refused = seating.takeSeat("pekka-tab", {
    gameId: save.gameId,
    seatId: "P1",
    identity: { userId: "user-pekka", userName: "Pekka", guestId: null },
  });
  assert.equal(refused.ok, false);
  assert.ok(
    seating.takeSeat("anna-tab", {
      gameId: save.gameId,
      seatId: "P1",
      identity: { userId: "user-anna", userName: "Anna", guestId: null },
    }).ok
  );
});
