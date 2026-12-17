import { isOver } from "../../shared/outcome.js";
import type { ClientIntent, GameState } from "../../shared/schemas.js";
import type { EventLog } from "./event-log.js";
import type { ValidationResult } from "../../shared/validation.js";
import { buildValidationState } from "./validation-state.js";
import { GAME_PLUGINS } from "./rules/registry.js";

function buildValidationStateForPlayer(
  gameState: GameState,
  events: EventLog,
  playerId: string
) {
  const probeIntent: ClientIntent = {
    type: "action",
    gameId: gameState.gameId,
    playerId,
    action: "probe",
  };
  return buildValidationState(gameState, events, probeIntent);
}

export async function validateMove(
  state: GameState,
  events: EventLog,
  intent: ClientIntent
): Promise<ValidationResult> {
  // Build a single ValidationState from the pre-move state + current event log
  const validationState = buildValidationState(state, events, intent);

  const plugin = GAME_PLUGINS[state.rulesId];
  if (!plugin) {
    return {
      valid: false,
      reason: `System Error: No plugin registered for rulesId="${state.rulesId}"`,
      engineEvents: [],
    };
  }

  try {
    return plugin.ruleModule.validate(validationState, intent);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      valid: false,
      reason: `Internal Rule Error (${state.rulesId}): ${msg}`,
      engineEvents: [],
    };
  }
}

/** Legal intents for `playerId` in `state`; none once the game has a winner. */
export function legalIntentsForPlayer(
  gameState: GameState,
  events: EventLog,
  playerId: string
): ClientIntent[] {
  if (isOver(gameState)) return [];
  const plugin = GAME_PLUGINS[gameState.rulesId];
  if (!plugin) return [];

  const validationState = buildValidationStateForPlayer(
    gameState,
    events,
    playerId
  );
  return (
    plugin.ruleModule.listLegalIntentsForPlayer(validationState, playerId) ?? []
  );
}

/**
 * What `playerId`'s view offers a human (drop targets, buttons). Games
 * without a view-specific list offer exactly the legal intents.
 */
export function legalIntentsForView(
  gameState: GameState,
  events: EventLog,
  playerId: string
): ClientIntent[] {
  if (isOver(gameState)) return [];
  const plugin = GAME_PLUGINS[gameState.rulesId];
  if (!plugin) return [];
  const listForView =
    plugin.ruleModule.listLegalIntentsForView ??
    plugin.ruleModule.listLegalIntentsForPlayer;

  const validationState = buildValidationStateForPlayer(
    gameState,
    events,
    playerId
  );
  return listForView.call(plugin.ruleModule, validationState, playerId) ?? [];
}
