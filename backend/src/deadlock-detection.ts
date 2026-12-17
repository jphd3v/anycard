import { isOver } from "../../shared/outcome.js";
import {
  DEADLOCK_ASSERT_PREFIX,
  type GameEvent,
  type GameState,
} from "../../shared/schemas.js";
import { appendEvent, getEvents } from "./state.js";
import type { EventLog } from "./event-log.js";
import { legalIntentsForPlayer, legalIntentsForView } from "./rule-engine.js";
import { GAME_PLUGINS } from "./rules/registry.js";
import { describeLifecycle } from "../../shared/lifecycle.js";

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
 * A person's seat can act if its bot list or its view offers an intent: a
 * person may pass through layouts that only the view offers, such as
 * half-finished rearrangements, while the bot list stays limited to complete
 * steps. A bot plays only from its bot list, so that alone counts for it.
 */
function countSeatIntents(
  state: GameState,
  events: EventLog,
  playerId: string
): number {
  const bot = legalIntentsForPlayer(state, events, playerId).length;
  if (state.players.find((player) => player.id === playerId)?.bot) return bot;
  return Math.max(bot, legalIntentsForView(state, events, playerId).length);
}

/**
 * Why `state` is a turn deadlock, as the fatal-error message, or null when
 * some seat can act, the game is over or it waits for its deal. Pure: hosts
 * decide whether a deadlock was already recorded for this state.
 */
export function findTurnDeadlock(
  state: GameState,
  events: EventLog
): string | null {
  const plugin = GAME_PLUGINS[state.rulesId];
  if (!plugin || !plugin.ruleModule.listLegalIntentsForPlayer) return null;
  if (isOver(state)) return null;
  // Before the deal a table waits for start-game, which is not a seat's turn.
  if (describeLifecycle(state).awaitingStart) return null;

  const currentPlayer = state.currentPlayer;
  let detail: string;
  try {
    if (currentPlayer && countSeatIntents(state, events, currentPlayer) > 0) {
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

    // With nobody to move, a seat that can act (a Ready press, say) keeps
    // the table going.
    if (!currentPlayer && otherPlayersWithIntents.length > 0) return null;

    const seats = otherPlayersWithIntents
      .map((entry) => `${entry.playerId}:${entry.count}`)
      .join(", ");
    detail = !currentPlayer
      ? `no current player and no player has legal intents. phase=${phase}`
      : otherPlayersWithIntents.length > 0
        ? `current player "${currentPlayer}" has no legal intents while other players do (${seats}). phase=${phase}`
        : `current player "${currentPlayer}" has no legal intents and no other player has legal intents. phase=${phase}`;
  } catch (error) {
    // Rules that cannot list the moves leave every seat stuck as surely.
    console.error("[DEADLOCK_ASSERT] Failed to evaluate deadlock", {
      gameId: state.gameId,
      error,
    });
    detail = `the rules failed while listing legal intents: ${error instanceof Error ? error.message : String(error)}`;
  }

  return `${DEADLOCK_ASSERT_PREFIX} ${detail} game=${state.gameId} rules=${state.rulesId}`;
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
  const events = getEvents(gameId);
  const stateVersion = events.length;
  if (deadlockAssertStateVersionByGame.get(gameId) === stateVersion) {
    return null;
  }
  const message = findTurnDeadlock(state, events);
  if (!message) {
    clearDeadlockAssertForGame(gameId);
    return null;
  }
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
}
