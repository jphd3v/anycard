import assert from "node:assert/strict";
import { validateMove as validateEngineMove } from "../../../backend/src/rule-engine.js";
import { runIntentStep } from "../../../backend/src/intent-step.js";
import type { Text } from "../../../shared/phrase.js";
import type {
  ClientIntent,
  GameEvent,
  GameState,
} from "../../../shared/schemas.js";

export { legalIntentsForPlayer } from "../../../backend/src/rule-engine.js";

export type StepResult =
  | { valid: true; engineEvents: GameEvent[]; state: GameState }
  | { valid: false; reason: Text; engineEvents: [] };

function assertUnmutated(
  label: string,
  inputs: { state: GameState; events: GameEvent[]; intent: ClientIntent },
  before: string
) {
  assert.equal(
    JSON.stringify(inputs),
    before,
    `${inputs.state.rulesId}: ${label} mutated its inputs for ${JSON.stringify(inputs.intent)}`
  );
}

/**
 * Runs `intent` through the engine's intent step, exactly as a live game
 * does. Events that the engine would skip or fail to apply are rule-module
 * bugs, so they fail the scenario instead of being ignored.
 */
export async function stepIntent(
  state: GameState,
  events: GameEvent[],
  intent: ClientIntent
): Promise<StepResult> {
  const before = JSON.stringify({ state, events, intent });
  const result = await runIntentStep(state, events, intent, {
    eventId: (index) => events.length + index + 1,
  });
  assertUnmutated("intent step", { state, events, intent }, before);

  if (!result.ok) {
    if (result.kind === "engine") {
      throw new Error(
        `${state.rulesId}: ${result.message} for ${JSON.stringify(intent)}`
      );
    }
    return { valid: false, reason: result.reason, engineEvents: [] };
  }
  if (result.warnings.length > 0) {
    throw new Error(
      `${state.rulesId}: ${result.warnings.join("; ")} for ${JSON.stringify(intent)}`
    );
  }
  return {
    valid: true,
    engineEvents: result.applied.map((applied) => applied.event),
    state: result.applied.at(-1)?.stateAfter ?? state,
  };
}

/**
 * Asks only the rule module, skipping the engine's shared pre-validation.
 * For coverage probes that deliberately reach rule branches the engine
 * would short-circuit; never use it to advance a game.
 */
export async function probeRules(
  state: GameState,
  events: GameEvent[],
  intent: ClientIntent
) {
  const before = JSON.stringify({ state, events, intent });
  const result = await validateEngineMove(state, events, intent);
  assertUnmutated("rule validation", { state, events, intent }, before);
  if (!result.valid) {
    assert.deepEqual(
      result.engineEvents,
      [],
      `${state.rulesId}: rejected intent emitted events`
    );
  }
  return result;
}
