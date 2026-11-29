import { isOver } from "../../../shared/outcome.js";
import { english } from "../../../shared/phrase.js";
import assert from "node:assert/strict";

import type {
  ClientIntent,
  GameEvent,
  GameState,
} from "../../../shared/schemas.js";
import { loadAndValidateGameConfig } from "../../../backend/src/game-config.js";
import { stepIntent, type StepResult } from "./validate.js";
import { GAME_PLUGINS } from "../../../backend/src/rules/registry.js";
import { buildValidationState } from "../../../backend/src/validation-state.js";
import {
  assertEngineEventPayloads,
  assertGlobalStateInvariants,
} from "./invariants.js";
import "../../../backend/src/game-data-fs.js";

function listLegalIntentsForPlayerLocal(
  state: GameState,
  events: GameEvent[],
  playerId: string
): ClientIntent[] {
  const plugin = GAME_PLUGINS[state.rulesId];
  if (!plugin || !plugin.ruleModule.listLegalIntentsForPlayer) return [];

  const dummyIntent: ClientIntent = {
    type: "action",
    gameId: state.gameId,
    playerId,
    action: "dummy",
  };
  const validationState = buildValidationState(state, events, dummyIntent);

  const stateBeforeProbe = JSON.stringify(state);
  const validationBeforeProbe = JSON.stringify(validationState);

  const intentsA =
    plugin.ruleModule.listLegalIntentsForPlayer(validationState, playerId) ??
    [];
  const intentsB =
    plugin.ruleModule.listLegalIntentsForPlayer(validationState, playerId) ??
    [];

  assert.deepStrictEqual(
    intentsB,
    intentsA,
    `[integration] legal probe idempotence failed for ${state.rulesId} (${playerId})`
  );
  assert.equal(
    JSON.stringify(state),
    stateBeforeProbe,
    `[integration] legal probe mutated game state for ${state.rulesId} (${playerId})`
  );
  assert.equal(
    JSON.stringify(validationState),
    validationBeforeProbe,
    `[integration] legal probe mutated validation snapshot for ${state.rulesId} (${playerId})`
  );

  return intentsA;
}

function probeViewHelpers(
  state: GameState,
  events: GameEvent[],
  playerId: string
) {
  const plugin = GAME_PLUGINS[state.rulesId];
  if (!plugin) return;

  const dummyIntent: ClientIntent = {
    type: "action",
    gameId: state.gameId,
    playerId,
    action: "dummy",
  };
  const validationState = buildValidationState(state, events, dummyIntent);

  if (plugin.ruleModule.listLegalIntentsForView) {
    const stateBeforeProbe = JSON.stringify(state);
    const intentsA =
      plugin.ruleModule.listLegalIntentsForView(validationState, playerId) ??
      [];
    const intentsB =
      plugin.ruleModule.listLegalIntentsForView(validationState, playerId) ??
      [];
    assert.deepStrictEqual(
      intentsB,
      intentsA,
      `[integration] legal view probe idempotence failed for ${state.rulesId} (${playerId})`
    );
    assert.equal(
      JSON.stringify(state),
      stateBeforeProbe,
      `[integration] legal view probe mutated game state for ${state.rulesId} (${playerId})`
    );
  }
}

async function runPluginLegalIntentIsolation(
  rulesId: string,
  forceAiPlayers: boolean
) {
  const seed = `LEGAL-INTENT-ISO-${rulesId}${forceAiPlayers ? "-AI" : ""}`;
  let state = loadAndValidateGameConfig(rulesId, seed);
  if (forceAiPlayers) {
    state = {
      ...state,
      players: state.players.map((player, index) => ({
        ...player,
        bot: index !== 0,
      })),
    };
  }
  state = { ...state, gameId: `${rulesId}-legal-intent-isolation` };
  const events: GameEvent[] = [];
  assertGlobalStateInvariants(
    state,
    events,
    listLegalIntentsForPlayerLocal,
    `legal-intent-isolation ${rulesId}: initial state`
  );

  const maxSteps = 6;
  for (let step = 0; step < maxSteps; step += 1) {
    if (isOver(state)) break;
    for (const player of state.players) {
      probeViewHelpers(state, events, player.id);
    }
    const playerId = state.currentPlayer ?? state.players[0]?.id;
    if (!playerId) break;

    const legalIntents = listLegalIntentsForPlayerLocal(
      state,
      events,
      playerId
    );
    if (legalIntents.length === 0) break;

    let selected: Extract<StepResult, { valid: true }> | undefined;
    for (const intent of legalIntents) {
      const chosen = { ...intent, gameId: state.gameId } as ClientIntent;
      const stateBeforeValidate = JSON.stringify(state);
      const eventsBeforeValidate = JSON.stringify(events);

      const resultA = await stepIntent(state, events, chosen);
      const resultB = await stepIntent(state, events, chosen);

      assert.deepStrictEqual(
        resultB,
        resultA,
        `[integration] validateMove determinism failed for ${rulesId} at step ${step}`
      );
      assert.equal(
        JSON.stringify(state),
        stateBeforeValidate,
        `[integration] validateMove mutated game state for ${rulesId} at step ${step}`
      );
      assert.equal(
        JSON.stringify(events),
        eventsBeforeValidate,
        `[integration] validateMove mutated input event log for ${rulesId} at step ${step}`
      );
      assert.ok(
        resultA.valid,
        `[integration] legal intent soundness failed for ${rulesId} at step ${step}: ${JSON.stringify(intent)} -> ${resultA.valid ? "" : english(resultA.reason)}`
      );
      assertEngineEventPayloads(
        resultA.engineEvents,
        `legal-intent-isolation ${rulesId}: step ${step}`
      );

      selected ??= resultA;
    }
    if (!selected) break;
    events.push(...selected.engineEvents);
    state = selected.state;
    assertGlobalStateInvariants(
      state,
      events,
      listLegalIntentsForPlayerLocal,
      `legal-intent-isolation ${rulesId}: step ${step}`
    );
  }

  console.log(
    `[integration] legal intent isolation: ${rulesId}${forceAiPlayers ? " (ai)" : ""} ok`
  );
}

export async function runLegalIntentIsolationTests() {
  const rulesIds = Object.keys(GAME_PLUGINS).sort();
  for (const rulesId of rulesIds) {
    await runPluginLegalIntentIsolation(rulesId, false);
    await runPluginLegalIntentIsolation(rulesId, true);
  }
}
