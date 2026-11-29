import { isOver } from "../shared/outcome.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");
const { withoutUndos } = await import("../backend/src/ai/undo.js");
const { scoreIntents } = await import("../backend/src/ai/simulation-bot.js");
const { ALL_GAME_PLUGINS, GAME_PLUGINS } =
  await import("../backend/src/rules/registry.js");

configureGameData(fsGameData);

const isPass = (intent: ClientIntent) =>
  intent.type === "action" && /pass/i.test(intent.action);

/**
 * A long match never ends inside a bot's playouts. These games say who is
 * ahead, so the playouts are judged by it and the bot's moves score apart
 * instead of all as a draw.
 */
for (const [rulesId, moves] of [
  ["kasino", 6],
  ["canasta", 30],
  ["burraco", 30],
] as const) {
  test(`${rulesId}: a bot can tell its moves apart before anyone wins`, async () => {
    let state: GameState = {
      ...loadAndValidateGameConfig(rulesId, `${rulesId}-standing`),
      gameId: "standing",
    };
    const events: GameEvent[] = [];
    const legal = () => {
      const seat = state.currentPlayer ?? state.players[0].id;
      return {
        seat,
        intents: withoutUndos(
          legalIntentsForPlayer(state, events, seat),
          events,
          seat,
          (intent) => intent
        ),
      };
    };
    for (let made = 0; made < moves; made += 1) {
      const { intents } = legal();
      const intent = intents.find((i) => !isPass(i)) ?? intents[0];
      const result = await stepIntent(state, events, intent);
      assert.ok(result.valid, JSON.stringify(intent));
      events.push(...result.engineEvents);
      state = result.state;
    }
    // At the start the seats stand level.
    const fresh = loadAndValidateGameConfig(rulesId, `${rulesId}-standing`);
    const evaluate = GAME_PLUGINS[rulesId].ruleModule.evaluateForSeat!;
    assert.equal(evaluate(fresh, fresh.players[0].id), 0.5);

    let { seat, intents } = legal();
    for (let made = 0; intents.length < 2 && made < 20; made += 1) {
      const result = await stepIntent(state, events, intents[0]);
      events.push(...result.engineEvents);
      if (result.valid) state = result.state;
      ({ seat, intents } = legal());
    }
    const scores = await scoreIntents({
      state,
      events,
      seat,
      intents,
      seed: "standing",
      budget: { samples: 2, playoutMoves: 30, maxSteps: Infinity },
    });
    for (const { score } of scores) {
      assert.ok(score >= 0 && score <= 1, `score ${score}`);
    }
    assert.ok(
      new Set(scores.map((scored) => scored.score)).size > 1,
      `the moves score apart: ${scores.map((s) => s.score.toFixed(3)).join(" ")}`
    );
  });
}

/**
 * Bots cut most playouts short, so every game says how a seat stands; a
 * fresh game stands level.
 */
for (const plugin of ALL_GAME_PLUGINS) {
  test(`${plugin.id}: a fresh game stands level for every seat`, () => {
    const evaluate = plugin.ruleModule.evaluateForSeat;
    assert.ok(evaluate, "the game gives its bots evaluateForSeat");
    const fresh = loadAndValidateGameConfig(plugin.id, `${plugin.id}-level`);
    for (const player of fresh.players) {
      assert.equal(evaluate(fresh, player.id), 0.5, player.id);
    }
  });
}

/**
 * A finished playout is judged by the evaluation, so a game over must read
 * its winner ahead, even when the cards have gone back to the deck.
 */
for (const rulesId of ["briscola", "scopa", "katko", "durak", "kasino"]) {
  test(`${rulesId}: a finished game reads its winner ahead`, async () => {
    let state: GameState = {
      ...loadAndValidateGameConfig(rulesId, `${rulesId}-finished`),
      gameId: "finished",
    };
    const events: GameEvent[] = [];
    for (let made = 0; made < 3000 && !isOver(state); made += 1) {
      const seat = state.currentPlayer ?? state.players[0].id;
      const intents = legalIntentsForPlayer(state, events, seat);
      const intent = intents.find((i) => !isPass(i)) ?? intents[0];
      const result = await stepIntent(state, events, intent);
      assert.ok(result.valid, JSON.stringify(intent));
      events.push(...result.engineEvents);
      state = result.state;
    }
    const { winner } = state;
    assert.ok(winner, "the game ends");
    const evaluate = GAME_PLUGINS[rulesId].ruleModule.evaluateForSeat!;
    for (const player of state.players) {
      const standing = evaluate(state, player.id);
      if (player.id === winner) assert.ok(standing > 0.5, player.id);
      else assert.ok(standing < 0.5, player.id);
    }
  });
}
