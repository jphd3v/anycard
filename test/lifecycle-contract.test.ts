import { isOver } from "../shared/outcome.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";
import { ALL_GAME_PLUGINS } from "../backend/src/rules/registry.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { legalIntentsForPlayer } from "../backend/src/rule-engine.js";
import { runIntentStep } from "../backend/src/intent-step.js";
import { describeLifecycle } from "../shared/lifecycle.js";
import "../backend/src/game-data-fs.js";

/**
 * Rule modules each gate play behind start-game themselves, and the frontend
 * overlay and the AI start logic read the same convention (`hasDealt`, via
 * shared/lifecycle.ts). This holds every game to it: while a table is
 * awaiting start, start-game is offered, no card can be played, and an
 * action is accepted only if the game lists it. Some games offer other ways
 * to begin (a different session mode), so actions are not limited to
 * start-game itself.
 */

const isStartGame = (intent: ClientIntent) =>
  intent.type === "action" && intent.action === "start-game";

/** Everything a client could try besides starting: every button, every pile. */
function probes(game: GameState, playerId: string): ClientIntent[] {
  const actions = game.actions.cells
    .filter((cell) => cell.id !== "start-game")
    .map((cell): ClientIntent => ({
      type: "action",
      gameId: game.gameId,
      playerId,
      action: cell.id,
    }));
  const pileIds = Object.keys(game.piles);
  const moves = pileIds.flatMap((fromPileId) => {
    const cardId = game.piles[fromPileId].cardIds.at(-1);
    if (cardId === undefined) return [];
    return pileIds
      .filter((toPileId) => toPileId !== fromPileId)
      .map((toPileId): ClientIntent => ({
        type: "move",
        gameId: game.gameId,
        playerId,
        fromPileId,
        toPileId,
        cardId,
      }));
  });
  return [...actions, ...moves];
}

async function assertOnlyStartGame(
  label: string,
  game: GameState,
  log: GameEvent[]
) {
  assert.ok(describeLifecycle(game).awaitingStart, `${label}: awaiting start`);
  const actor = game.currentPlayer ?? game.players[0].id;
  const offered = legalIntentsForPlayer(game, log, actor);
  assert.ok(offered.some(isStartGame), `${label}: start-game is offered`);
  for (const player of game.players) {
    const move = legalIntentsForPlayer(game, log, player.id).find(
      (intent) => intent.type === "move"
    );
    assert.equal(move, undefined, `${label}: ${player.id} may move a card`);
  }
  const offeredActions = new Set(
    offered.flatMap((intent) =>
      intent.type === "action" ? [intent.action] : []
    )
  );
  for (const probe of probes(game, actor)) {
    if (probe.type === "action" && offeredActions.has(probe.action)) continue;
    const result = await runIntentStep(game, log, probe, {
      eventId: (index) => log.length + index + 1,
    });
    assert.equal(
      result.ok,
      false,
      `${label}: ${JSON.stringify(probe)} was accepted before the deal`
    );
  }
}

async function play(game: GameState, log: GameEvent[], intent: ClientIntent) {
  const result = await runIntentStep(game, log, intent, {
    eventId: (index) => log.length + index + 1,
  });
  assert.ok(result.ok, JSON.stringify(result));
  log.push(...result.applied.map((applied) => applied.event));
  return result.applied.at(-1)?.stateAfter ?? game;
}

for (const plugin of ALL_GAME_PLUGINS) {
  test(`${plugin.id}: nothing but starting is possible while awaiting start`, async () => {
    let game: GameState = {
      ...loadAndValidateGameConfig(plugin.id, "LIFECYCLE-1"),
      gameId: `${plugin.id}-lifecycle`,
    };
    const log: GameEvent[] = [];
    await assertOnlyStartGame(`${plugin.id} before the first deal`, game, log);

    // Play first legal moves until the next deal waits for start-game.
    for (let step = 0; step < 3000 && !isOver(game); step += 1) {
      const lifecycle = describeLifecycle(game);
      if (step > 0 && lifecycle.awaitingStart) {
        await assertOnlyStartGame(`${plugin.id} between deals`, game, log);
        return;
      }
      const actor = game.currentPlayer ?? game.players[0].id;
      const [next] = legalIntentsForPlayer(game, log, actor);
      if (!next) return;
      game = await play(game, log, { ...next, gameId: game.gameId });
    }
  });
}
