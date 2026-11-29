import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";

const { ALL_GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, validateMove } =
  await import("../backend/src/rule-engine.js");
const { runIntentStep } = await import("../backend/src/intent-step.js");
const { buildValidationState } =
  await import("../backend/src/validation-state.js");
const { isOver } = await import("../shared/outcome.js");

/**
 * A game that derives its table display (`deriveDisplay`) has the action
 * buttons and scoreboards set once, by the intent step, after every move: the
 * module never emits them by hand, and what the table shows is always what
 * the hook says of the state the move left.
 */

const deriving = ALL_GAME_PLUGINS.filter(
  (plugin) => plugin.ruleModule.deriveDisplay
);

test("some games derive their display", () => {
  assert.ok(deriving.length > 0);
});

for (const plugin of deriving) {
  test(`${plugin.id}: the table shows what deriveDisplay says after every move`, async () => {
    const derive = plugin.ruleModule.deriveDisplay!;
    let game: GameState = {
      ...loadAndValidateGameConfig(plugin.id, "DERIVE-1"),
      gameId: `${plugin.id}-derive`,
    };
    const log: GameEvent[] = [];
    let steps = 0;
    for (; steps < 400 && !isOver(game); steps += 1) {
      const actor = game.currentPlayer ?? game.players[0].id;
      const [next] = legalIntentsForPlayer(game, log, actor);
      if (!next) break;
      const intent: ClientIntent = { ...next, gameId: game.gameId };

      const own = await validateMove(game, log, intent);
      assert.ok(own.valid, JSON.stringify(own));
      for (const event of own.engineEvents ?? []) {
        assert.ok(
          event.type !== "set-actions" && event.type !== "set-scoreboards",
          `${plugin.id} emits ${event.type} by hand`
        );
      }

      const result = await runIntentStep(game, log, intent, {
        eventId: (index) => log.length + index + 1,
      });
      assert.ok(result.ok, JSON.stringify(result));
      log.push(...result.applied.map((applied) => applied.event));
      game = result.applied.at(-1)?.stateAfter ?? game;

      const shown = derive(buildValidationState(game, log, intent));
      assert.deepEqual(game.actions, shown.actions, `step ${steps}: actions`);
      assert.deepEqual(
        game.scoreboards,
        shown.scoreboards,
        `step ${steps}: scoreboards`
      );
    }
    assert.ok(steps > 20, `${plugin.id}: played ${steps} moves`);
  });
}
