import { test } from "node:test";
import assert from "node:assert/strict";
import "../backend/src/game-data-fs.js";

const tables = await import("../backend/src/session/tables.js");
const { closeGame, getHumanTurnNumber, projectState } =
  await import("../backend/src/state.js");
const { projectionInputs } =
  await import("../backend/src/projection-inputs.js");
const { projectSeat } = await import("../backend/src/view-projection.js");
const { chooseBySimulation, getAiDecisionContext } =
  await import("../backend/src/ai/ai-policy.js");
const { AI_BUDGET } = await import("../backend/src/ai/ai-turn.js");
const { submitIntent } =
  await import("../backend/src/session/intent-pipeline.js");
const { describeLifecycle } = await import("../shared/lifecycle.js");

/**
 * Random playouts let Kasino's table fill with cards, and listing captures
 * on a crowded table once took minutes, so P2's first turn from this seed
 * never ended. The choices are made as a bot turn makes them, with the live
 * budget; the bot never yields while it thinks, so only the clock around
 * each choice can tell.
 */
test("kasino: bot turns from FIXTURE-kasino-1 each choose within seconds", async () => {
  const created = tables.createTable("kasino", "FIXTURE-kasino-1");
  assert.ok(created.ok);
  const { gameId } = created;
  let slowest = 0;
  for (let turn = 0; turn < 8; turn += 1) {
    const game = projectState(gameId)!;
    const seat = game.currentPlayer ?? game.players[0].id;
    if (describeLifecycle(game).awaitingStart) {
      const started = await submitIntent({
        type: "action",
        action: "start-game",
        gameId,
        playerId: seat,
      });
      assert.ok(started.ok);
      continue;
    }
    const inputs = projectionInputs(game);
    const projection = projectSeat(game, inputs, seat);
    const startedAt = Date.now();
    const intent = await chooseBySimulation(
      {
        gameId,
        rulesId: game.rulesId,
        playerId: seat,
        view: projection.view,
        candidates: getAiDecisionContext(projection).candidates,
        turnNumber: getHumanTurnNumber(gameId),
        table: {
          state: game,
          events: inputs.events,
          viewSalt: inputs.viewSalt,
        },
      },
      { status: () => {} },
      AI_BUDGET
    );
    slowest = Math.max(slowest, Date.now() - startedAt);
    assert.ok(intent, `${seat} has a move`);
    const played = await submitIntent(intent);
    assert.ok(played.ok, JSON.stringify(played));
  }
  closeGame(gameId);
  assert.ok(slowest < 5_000, `slowest choice took ${slowest} ms`);
});
