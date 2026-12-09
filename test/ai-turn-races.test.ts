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
const { runAiTurn } = await import("../backend/src/ai/ai-turn.js");
const sessionNotifier = await import("../backend/src/session/notifier.js");

// Tests: backend/src/ai/ai-turn.ts, a table that changes while a bot thinks.

sessionNotifier.setSessionNotifier({
  stateChanged: () => {},
  gameRestarted: () => {},
  engineWarning: () => {},
  workFailed: () => {},
  status: () => {},
});

async function playOne(gameId: string): Promise<void> {
  const game = state.projectState(gameId)!;
  const [intent] = legalIntentsForPlayer(
    game,
    state.getEvents(gameId),
    game.currentPlayer!
  );
  const { refused } = await pipeline.replayMoves(gameId, [
    { ...intent, gameId } as ClientIntent,
  ]);
  assert.equal(refused, undefined);
}

/** A dealt game where P1, a person, has just passed the turn to bot P2. */
async function botToMove(seed: string): Promise<string> {
  const created = tables.createTable("crazy-eights", seed);
  assert.ok(created.ok);
  const { gameId } = created;
  const started = await pipeline.submitIntent({
    type: "action",
    gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.ok);
  while (state.projectState(gameId)!.currentPlayer !== "P2") {
    await playOne(gameId);
  }
  state.setSeatBot(gameId, "P2", true);
  return gameId;
}

/** A policy that picks its first candidate once the test lets it. */
function heldPolicy() {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let asked = () => {};
  const thinking = new Promise<void>((resolve) => (asked = resolve));
  return {
    thinking,
    release,
    policy: async (input: { candidates: { intent: ClientIntent }[] }) => {
      asked();
      await released;
      return input.candidates[0]?.intent ?? null;
    },
  };
}

const fatalErrors = (gameId: string) =>
  state.getEvents(gameId).filter((event) => event.type === "fatal-error");
const moveCount = (gameId: string) =>
  state.getGameHistory(gameId)!.executedIntents.length;

test("a take-back while a bot thinks leaves the bot's move unplayed, without an error", async () => {
  const gameId = await botToMove("AI-RACE-TAKE-BACK");
  const held = heldPolicy();
  const turn = runAiTurn(gameId, "P2", held.policy, 0);
  await held.thinking;
  assert.ok(await takeBackLastPersonMove(gameId));
  const afterTakeBack = moveCount(gameId);
  held.release();
  await turn;

  assert.deepEqual(fatalErrors(gameId), []);
  assert.equal(moveCount(gameId), afterTakeBack);
  assert.equal(state.projectState(gameId)!.currentPlayer, "P1");
});

test("a seat its person takes back while the bot thinks gets no bot move", async () => {
  const gameId = await botToMove("AI-RACE-RETURN");
  const held = heldPolicy();
  const turn = runAiTurn(gameId, "P2", held.policy, 0);
  await held.thinking;
  state.setSeatBot(gameId, "P2", false);
  const before = moveCount(gameId);
  held.release();
  await turn;

  assert.deepEqual(fatalErrors(gameId), []);
  assert.equal(moveCount(gameId), before);
  assert.equal(state.projectState(gameId)!.currentPlayer, "P2");
});
