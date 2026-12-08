import type {
  ClientIntent,
  GameErrorCode,
  GameState,
  LastAction,
} from "../../../shared/schemas.js";
import type { EngineEvent } from "../../../shared/validation.js";
import {
  appendEvent,
  appendEvents,
  appendExecutedIntentFromClientIntent,
  getEvents,
  getHumanTurnNumber,
  getViewSalt,
  projectState,
  resetGame as resetGameState,
  resetGameWithSeed,
  trimFinishedGamesNow,
} from "../state.js";
import { runIntentStep, type IntentStepResult } from "../intent-step.js";
import { resolveEngineCardId } from "../view-ids.js";
import { maybeScheduleAiTurn } from "../ai/ai-scheduler.js";
import {
  checkAndRecordTurnDeadlock,
  clearDeadlockAssertForGame,
} from "../deadlock-detection.js";
import { findActionLabel, findMoveLabel } from "../move-labels.js";
import { notifier, type RecentChange } from "./notifier.js";
import { english, phrase, type Text } from "../../../shared/phrase.js";

/**
 * The intent pipeline is the only way a game's event log changes. Every
 * submitted intent (from a player's socket or the backend AI) runs through
 * the same steps, one game at a time:
 *
 *   authorize → map view card ids to engine ids → local pre-validation →
 *   rule validation → attribute, check and append engine events →
 *   turn-deadlock self-check → notify viewers → record the game log →
 *   schedule the next AI turn
 *
 * Seat control changes, resets and fatal errors share the per-game queue.
 * Intents arrive with view card ids, exactly as clients see them. Delivery to
 * clients goes through the `SessionNotifier` port (`notifier.ts`) so the
 * pipeline can run without socket.io.
 */

export type IntentRejection =
  /** Not allowed or not possible; clients show it as an error. */
  | { kind: "error"; message: Text; code?: GameErrorCode }
  /** A legal-move check failed; clients roll back the optimistic move. */
  | { kind: "invalid"; reason: Text }
  /** The intent broke while being applied; already reported to the room. */
  | { kind: "engine"; message: string };

export type IntentOutcome =
  | { ok: true; events: EngineEvent[]; lastAction: LastAction }
  | ({ ok: false } & IntentRejection);

/**
 * Runs against the pre-move state, inside the game's queue. Return the intent
 * to execute (possibly with a substituted acting seat) or a rejection.
 */
export type IntentAuthorizer = (
  state: GameState,
  intent: ClientIntent
) =>
  | { ok: true; intent: ClientIntent }
  | { ok: false; message: Text; code?: GameErrorCode };

const gameWork = new Map<string, Promise<void>>();

/**
 * Runs `work` after every earlier piece of work for the same game, so intents,
 * resets and fatal errors never interleave on one event log.
 */
function runExclusive<T>(
  gameId: string,
  work: () => Promise<T> | T
): Promise<T> {
  const previous = gameWork.get(gameId) ?? Promise.resolve();
  const result = previous.then(() => work());
  const settled = result.then(
    () => undefined,
    (err: unknown) => {
      console.error("[pipeline] game work failed", { gameId, error: err });
      notifier.workFailed(
        gameId,
        err instanceof Error ? err.message : "An unexpected error occurred"
      );
    }
  );
  gameWork.set(gameId, settled);
  void settled.finally(() => {
    if (gameWork.get(gameId) === settled) gameWork.delete(gameId);
  });
  return result;
}

export function forgetGameWork(gameId: string): void {
  gameWork.delete(gameId);
}

export function submitIntent(
  intent: ClientIntent,
  authorize?: IntentAuthorizer
): Promise<IntentOutcome> {
  return runExclusive(intent.gameId, async () => {
    try {
      return await processIntent(intent, authorize);
    } catch (err) {
      console.error("[pipeline] structural error", err);
      return {
        ok: false,
        kind: "invalid",
        reason:
          err instanceof Error
            ? err.message
            : "Move rejected due to structural error.",
      };
    }
  });
}

async function processIntent(
  submitted: ClientIntent,
  authorize?: IntentAuthorizer
): Promise<IntentOutcome> {
  const gameId = submitted.gameId;
  const state = projectState(gameId);
  if (!state) {
    return {
      ok: false,
      kind: "error",
      message: phrase("This game can no longer be found."),
      code: "game-not-found",
    };
  }

  let intent = submitted;
  if (authorize) {
    const decision = authorize(state, submitted);
    if (!decision.ok) {
      return {
        ok: false,
        kind: "error",
        message: decision.message,
        ...(decision.code ? { code: decision.code } : {}),
      };
    }
    intent = decision.intent;
  }

  const intentForEngine = toEngineCardIds(state, intent);
  if (!intentForEngine) {
    return { ok: false, kind: "invalid", reason: "Unknown card" };
  }

  const turnNumberForLog = getHumanTurnNumber(gameId);
  let step: IntentStepResult;
  try {
    step = await runIntentStep(state, getEvents(gameId), intentForEngine, {
      eventId: () => Date.now(),
    });
  } catch (error) {
    console.error("Intent validation failed", error);
    return {
      ok: false,
      kind: "error",
      message:
        error instanceof Error ? error.message : "Failed to validate move",
    };
  }
  if (!step.ok && step.kind === "invalid") return step;
  if (!step.ok) {
    console.error("Engine failed to apply event", step.message);
    notifier.engineWarning(gameId, step.message);
    return { ok: false, kind: "engine", message: step.message };
  }
  appendEvents(
    gameId,
    step.applied.map((applied) => applied.event)
  );
  const events = step.applied.map((applied) => applied.engineEvent);

  let nextState: GameState | null;
  try {
    nextState = projectState(gameId);
  } catch (error) {
    nextState = null;
    console.error("Engine failed to project state", error);
  }
  if (!nextState) {
    const message = "Engine failed to project state";
    notifier.engineWarning(gameId, message);
    return { ok: false, kind: "error", message };
  }

  const lastAction: LastAction = {
    id: Math.random().toString(36).substring(2, 11),
    playerId: intent.playerId,
    action: intent.type === "action" ? intent.action : "move",
    label:
      intent.type === "action"
        ? findActionLabel(state, intent.action)
        : findMoveLabel(state, intentForEngine),
    ...(intent.type === "action" &&
    state.actions?.cells?.find((cell) => cell.id === intent.action)?.quiet
      ? { quiet: true }
      : {}),
    ...(intentForEngine.type === "move"
      ? {
          cardId: intentForEngine.cardId,
          fromPileId: intentForEngine.fromPileId,
          toPileId: intentForEngine.toPileId,
        }
      : {}),
  };

  notifyAfterChange(
    nextState,
    events.length > 0
      ? {
          events,
          statesAfter: step.applied.map((applied) => applied.stateAfter),
          lastAction,
        }
      : { lastAction }
  );
  appendExecutedIntentFromClientIntent(
    gameId,
    intentForEngine,
    turnNumberForLog
  );
  setTimeout(() => maybeScheduleAiTurn(gameId), 0);
  trimFinishedGamesNow();

  return { ok: true, events, lastAction };
}

/**
 * Replays a saved game's moves (in engine card ids) onto a game just created
 * from the save's seeded start, inside the game's queue. Nobody is notified
 * and no bot is scheduled; the moves are journaled as if played. Stops at the
 * first move the rules refuse and reports it.
 */
export function replayMoves(
  gameId: string,
  moves: ClientIntent[]
): Promise<{ applied: number; refused?: string }> {
  return runExclusive(gameId, () => replayInQueue(gameId, moves));
}

/**
 * Replaces the game's history with `moves` replayed from its seeded start,
 * inside the game's queue, and shows the result to viewers as a restart.
 * Seat control is kept. Stops at the first move the rules refuse.
 */
export function rebuildGame(
  gameId: string,
  moves: ClientIntent[]
): Promise<{ applied: number; refused?: string } | null> {
  return runExclusive(gameId, async () => {
    if (!projectState(gameId)) return null;
    resetGameState(gameId);
    const result = await replayInQueue(gameId, moves);
    clearDeadlockAssertForGame(gameId);
    notifier.gameRestarted(gameId);
    setTimeout(() => maybeScheduleAiTurn(gameId), 0);
    return result;
  });
}

async function replayInQueue(
  gameId: string,
  moves: ClientIntent[]
): Promise<{ applied: number; refused?: string }> {
  for (const [index, move] of moves.entries()) {
    const state = projectState(gameId);
    if (!state) return { applied: index, refused: "Game not found" };
    const turnNumber = getHumanTurnNumber(gameId);
    const step = await runIntentStep(state, getEvents(gameId), move, {
      eventId: () => Date.now(),
    });
    if (!step.ok) {
      return {
        applied: index,
        refused: step.kind === "invalid" ? english(step.reason) : step.message,
      };
    }
    appendEvents(
      gameId,
      step.applied.map((applied) => applied.event)
    );
    appendExecutedIntentFromClientIntent(gameId, move, turnNumber);
  }
  return { applied: moves.length };
}

/**
 * Runs the turn-deadlock self-check on `state`, then notifies viewers once:
 * with the recorded deadlock if there is one, otherwise with `change`.
 */
function notifyAfterChange(state: GameState, change?: RecentChange): void {
  const deadlock = change?.events?.some((event) => event.type === "fatal-error")
    ? null
    : checkAndRecordTurnDeadlock(state.gameId, state);
  if (deadlock) {
    notifier.stateChanged(state.gameId, { events: [deadlock] });
  } else {
    notifier.stateChanged(state.gameId, change);
  }
}

/** Intents carry per-viewer card ids; the engine only understands its own. */
function toEngineCardIds(
  state: GameState,
  intent: ClientIntent
): ClientIntent | null {
  if (intent.type !== "move") return intent;
  const viewSalt = getViewSalt(state.gameId);
  const toEngine = (viewCardId: number) =>
    resolveEngineCardId(viewCardId, viewSalt, intent.playerId, state);
  const targetIndex =
    typeof intent.targetIndex === "number"
      ? { targetIndex: intent.targetIndex }
      : {};
  const base = {
    type: "move" as const,
    gameId: intent.gameId,
    playerId: intent.playerId,
    fromPileId: intent.fromPileId,
    toPileId: intent.toPileId,
    ...targetIndex,
  };

  if (intent.cardIds && intent.cardIds.length > 0) {
    const engineCardIds: number[] = [];
    for (const viewCardId of intent.cardIds) {
      const engineCardId = toEngine(viewCardId);
      if (engineCardId == null) return null;
      engineCardIds.push(engineCardId);
    }
    return { ...base, cardIds: engineCardIds };
  }
  if (intent.cardId !== undefined) {
    const engineCardId = toEngine(intent.cardId);
    if (engineCardId == null) return null;
    return { ...base, cardId: engineCardId };
  }
  return intent;
}

/**
 * Restarts a game from its initial state (reshuffled when `seed` is given),
 * ordered with any intents already queued, then tells viewers and schedules
 * the first AI turn. Returns false for unknown games.
 */
export function resetGame(gameId: string, seed?: string): Promise<boolean> {
  return runExclusive(gameId, () => {
    if (!projectState(gameId)) return false;
    if (seed === undefined) {
      resetGameState(gameId);
    } else if (!resetGameWithSeed(gameId, seed)) {
      return false;
    }
    clearDeadlockAssertForGame(gameId);
    notifier.gameRestarted(gameId);
    setTimeout(() => maybeScheduleAiTurn(gameId), 0);
    return true;
  });
}

/**
 * Changes who controls seats (a person or a bot), ordered with intents for
 * the same game. `change` sees the current state, applies its bot flag
 * changes and returns whether anything changed; only then are viewers
 * notified. Seat control lives outside the event log, but authorizers and
 * rule modules read it, so the turn-deadlock self-check runs afterwards.
 */
export function runSeatControlChange(
  gameId: string,
  change: (state: GameState) => boolean | Promise<boolean>
): Promise<boolean> {
  return runExclusive(gameId, async () => {
    const state = projectState(gameId);
    if (!state || !(await change(state))) return false;
    const nextState = projectState(gameId);
    if (nextState) notifyAfterChange(nextState);
    return true;
  });
}

/** Records an unrecoverable problem in the event log and shows it to viewers. */
export function reportFatalError(
  gameId: string,
  message: string,
  source: "ai" | "rules" | "engine"
): Promise<void> {
  return runExclusive(gameId, () => {
    if (!projectState(gameId)) return;
    appendEvent(gameId, {
      id: Date.now(),
      gameId,
      playerId: null,
      type: "fatal-error",
      message,
      source,
    });
    console.error(`[FATAL] Game ${gameId}: ${source} - ${message}`);
    notifier.stateChanged(gameId, {
      events: [{ type: "fatal-error", message, source }],
    });
  });
}
