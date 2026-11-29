import { isOver } from "../../shared/outcome.js";
import {
  DEADLOCK_ASSERT_PREFIX,
  type GameEvent,
  type GameState,
} from "../../shared/schemas.js";
import { appendEvent, getEvents } from "./state.js";
import { legalIntentsForPlayer, legalIntentsForView } from "./rule-engine.js";
import { GAME_PLUGINS } from "./rules/registry.js";

/**
 * A turn deadlock is an engine self-check: the current player has no legal
 * intents, and neither does anyone else — a sign the engine reached a state
 * it can't progress from. Recording one both detects it and records the
 * fatal-error event, since a caller must never observe a "detected" deadlock
 * that wasn't also logged: the dedup cache below is this module's alone.
 */

const deadlockAssertStateVersionByGame = new Map<string, number>();

export function clearDeadlockAssertForGame(gameId: string): void {
  deadlockAssertStateVersionByGame.delete(gameId);
}

/**
 * A seat can act if its bot list or its view offers an intent. A person may
 * pass through layouts that only the view offers, such as half-finished
 * rearrangements, while the bot list stays limited to complete steps.
 */
function countSeatIntents(
  state: GameState,
  events: GameEvent[],
  playerId: string
): number {
  return Math.max(
    legalIntentsForPlayer(state, events, playerId).length,
    legalIntentsForView(state, events, playerId).length
  );
}

/**
 * Checks for a turn deadlock in `state` and, if found, appends the
 * fatal-error event and records the dedup cache entry so the same state
 * version isn't re-flagged on the next check. Only the intent pipeline calls
 * this, inside the game's queue. Returns the event to
 * broadcast, or null if there's no deadlock (or it was already recorded for
 * this state version).
 */
export function checkAndRecordTurnDeadlock(
  gameId: string,
  state: GameState
): GameEvent | null {
  const plugin = GAME_PLUGINS[state.rulesId];
  if (!plugin || !plugin.ruleModule.listLegalIntentsForPlayer) {
    return null;
  }

  if (isOver(state)) {
    clearDeadlockAssertForGame(gameId);
    return null;
  }

  const currentPlayer = state.currentPlayer;
  if (!currentPlayer) {
    clearDeadlockAssertForGame(gameId);
    return null;
  }

  const events = getEvents(gameId);
  const stateVersion = events.length;
  if (deadlockAssertStateVersionByGame.get(gameId) === stateVersion) {
    return null;
  }

  try {
    if (countSeatIntents(state, events, currentPlayer) > 0) {
      clearDeadlockAssertForGame(gameId);
      return null;
    }

    const otherPlayersWithIntents = state.players
      .map((player) => player.id)
      .filter((playerId) => playerId !== currentPlayer)
      .map((playerId) => ({
        playerId,
        count: countSeatIntents(state, events, playerId),
      }))
      .filter((entry) => entry.count > 0);

    const rulesState =
      state.rulesState && typeof state.rulesState === "object"
        ? (state.rulesState as Record<string, unknown>)
        : null;
    const phase =
      rulesState && typeof rulesState.phase === "string"
        ? rulesState.phase
        : "unknown";

    const detail =
      otherPlayersWithIntents.length > 0
        ? `current player "${currentPlayer}" has no legal intents while other players do (${otherPlayersWithIntents
            .map((entry) => `${entry.playerId}:${entry.count}`)
            .join(", ")})`
        : `current player "${currentPlayer}" has no legal intents and no other player has legal intents`;

    const message = `${DEADLOCK_ASSERT_PREFIX} ${detail}. game=${gameId} rules=${state.rulesId} phase=${phase}`;

    const fatalEvent: GameEvent = {
      id: Date.now(),
      gameId,
      playerId: null,
      type: "fatal-error",
      message,
      source: "engine",
    };
    appendEvent(gameId, fatalEvent);
    deadlockAssertStateVersionByGame.set(gameId, stateVersion + 1);
    return fatalEvent;
  } catch (error) {
    console.error("[DEADLOCK_ASSERT] Failed to evaluate deadlock", {
      gameId,
      error,
    });
    return null;
  }
}
