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
  | {
      valid: true;
      engineEvents: GameEvent[];
      state: GameState;
      /** The state right after each engine event. */
      statesAfter: GameState[];
    }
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
 * Freezes `value` and everything reachable from it, so code that mutates its
 * inputs throws at the offending line. Already-frozen subtrees are skipped,
 * which keeps refreezing a growing event history cheap.
 */
function deepFreeze(value: unknown): void {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return;
  }
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
}

/**
 * Runs `intent` through the engine's intent step, exactly as a live game
 * does. Events that the engine refuses or fails to apply are rule-module
 * bugs, so they fail the scenario instead of refusing the move. The inputs are
 * frozen first: the engine must never mutate them.
 */
export async function stepIntent(
  state: GameState,
  events: GameEvent[],
  intent: ClientIntent
): Promise<StepResult> {
  deepFreeze(state);
  for (const event of events) deepFreeze(event);
  deepFreeze(intent);
  const eventCount = events.length;
  const result = await runIntentStep(state, events, intent, {
    eventId: (index) => events.length + index + 1,
  });
  assert.equal(
    events.length,
    eventCount,
    `${state.rulesId}: intent step changed the event history for ${JSON.stringify(intent)}`
  );

  if (!result.ok) {
    if (result.kind === "engine") {
      throw new Error(
        `${state.rulesId}: ${result.message} for ${JSON.stringify(intent)}`
      );
    }
    return { valid: false, reason: result.reason, engineEvents: [] };
  }
  return {
    valid: true,
    engineEvents: result.applied.map((applied) => applied.event),
    state: result.applied.at(-1)?.stateAfter ?? state,
    statesAfter: result.applied.map((applied) => applied.stateAfter),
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
