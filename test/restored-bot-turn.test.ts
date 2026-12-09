import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const state = await import("../backend/src/state.js");
const tables = await import("../backend/src/session/tables.js");
const pipeline = await import("../backend/src/session/intent-pipeline.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const { restoreSavedGame, savedGameOf } =
  await import("../backend/src/session/saved-games.js");
const { createTableHost } =
  await import("../backend/src/session/table-host.js");

// Tests: a game restored from its save after a restart, with a bot to move.

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a restored game whose turn is a bot's goes on once someone opens it", async () => {
  const created = tables.createTable("crazy-eights", "RESTORED-BOT-TURN");
  assert.ok(created.ok);
  const { gameId } = created;
  assert.ok(
    (
      await pipeline.submitIntent({
        type: "action",
        gameId,
        playerId: "P1",
        action: "start-game",
      })
    ).ok
  );
  while (state.projectState(gameId)!.currentPlayer !== "P2") {
    const game = state.projectState(gameId)!;
    const [intent] = legalIntentsForPlayer(
      game,
      state.getEvents(gameId),
      game.currentPlayer!
    );
    await pipeline.replayMoves(gameId, [{ ...intent, gameId } as ClientIntent]);
  }
  state.setSeatBot(gameId, "P2", true);
  const save = savedGameOf(gameId)!;
  // The server restarts: the game is only in its save.
  state.closeGame(gameId);

  const host = createTableHost({
    transport: {
      send: () => {},
      sendToGame: () => {},
      sendToAll: () => {},
      connectionsIn: async () => [],
      enterRoom: async () => {},
      leaveRoom: () => {},
      isInRoom: () => true,
      closeRoom: () => {},
    },
    identityOf: (connectionId) => ({ userId: null, guestId: connectionId }),
    findGame: async (id) => {
      if (!state.projectState(id)) await restoreSavedGame(save);
      return null;
    },
  });
  await host.command("ann", "game:join", [{ gameId, playerId: "P1" }]);

  const moves = save.moves.length;
  for (let tries = 0; tries < 200; tries += 1) {
    if (state.getGameHistory(gameId)!.executedIntents.length > moves) break;
    await pause(10);
  }
  assert.ok(
    state.getGameHistory(gameId)!.executedIntents.length > moves,
    "the bot moved"
  );
  state.closeGame(gameId);
});
