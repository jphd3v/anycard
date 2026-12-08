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
const { takeBackLastPersonMove } =
  await import("../backend/src/session/saved-games.js");
const sessionNotifier = await import("../backend/src/session/notifier.js");

sessionNotifier.setSessionNotifier({
  stateChanged: () => {},
  gameRestarted: () => {},
  engineWarning: () => {},
  workFailed: () => {},
  status: () => {},
});

/** Plays the current seat's first legal move, in engine card ids. */
async function playOne(gameId: string): Promise<void> {
  const game = state.projectState(gameId)!;
  const seat = game.currentPlayer!;
  const [intent] = legalIntentsForPlayer(game, state.getEvents(gameId), seat);
  const { refused } = await pipeline.replayMoves(gameId, [
    { ...intent, gameId } as ClientIntent,
  ]);
  assert.equal(refused, undefined);
}

async function dealtGame(seed: string): Promise<string> {
  const created = tables.createTable("crazy-eights", seed);
  assert.ok(created.ok);
  const outcome = await pipeline.submitIntent({
    type: "action",
    gameId: created.gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(outcome.ok);
  return created.gameId;
}

const moveCount = (gameId: string) =>
  state.getGameHistory(gameId)!.executedIntents.length;

test("taking back replays the game up to the last move a person made", async () => {
  const gameId = await dealtGame("TAKE-BACK-1");
  await playOne(gameId);
  const before = JSON.stringify(state.projectState(gameId)!.piles);
  const moves = moveCount(gameId);
  await playOne(gameId);

  assert.ok(await takeBackLastPersonMove(gameId));
  assert.equal(moveCount(gameId), moves);
  assert.equal(JSON.stringify(state.projectState(gameId)!.piles), before);
});

test("taking back also undoes the bot moves after the person's", async () => {
  const gameId = await dealtGame("TAKE-BACK-2");
  const person = state.projectState(gameId)!.currentPlayer!;
  const bot = person === "P1" ? "P2" : "P1";
  // The person's turn may hold several moves (a draw, then a play).
  let beforeLast = moveCount(gameId);
  while (state.projectState(gameId)!.currentPlayer === person) {
    beforeLast = moveCount(gameId);
    await playOne(gameId);
  }
  state.setSeatBot(gameId, bot, true);
  await playOne(gameId);

  assert.ok(await takeBackLastPersonMove(gameId));
  assert.equal(moveCount(gameId), beforeLast);
  assert.equal(state.projectState(gameId)!.currentPlayer, person);
});

test("a fatal error is gone once the move before it is taken back", async () => {
  const gameId = await dealtGame("TAKE-BACK-3");
  await playOne(gameId);
  await pipeline.reportFatalError(gameId, "stuck", "ai");
  assert.ok(await takeBackLastPersonMove(gameId));
  assert.ok(
    state.getEvents(gameId).every((event) => event.type !== "fatal-error")
  );
});
