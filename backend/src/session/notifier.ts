import type { GameState, LastAction } from "../../../shared/schemas.js";
import type { EngineEvent } from "../../../shared/validation.js";

/** What just happened to a game, for client animations and labels. */
export type RecentChange = {
  /** Engine events just applied, in order. */
  events?: EngineEvent[];
  /** The state right after each of `events`, when the sender has it. */
  statesAfter?: GameState[];
  lastAction?: LastAction;
};

export type StatusTone = "info" | "success" | "warning" | "error";
export type StatusSource = "ai" | "rules" | "engine" | "app";

/**
 * Every message the session and AI modules send to clients goes through this
 * port, so they run without a network (the Table host in the app, an in-memory
 * recorder in tests).
 */
export interface SessionNotifier {
  /** The game's state changed. */
  stateChanged(gameId: string, change?: RecentChange): void;
  /** The game restarted from its initial state; seats are unchanged. */
  gameRestarted(gameId: string): void;
  /** A non-fatal engine problem every viewer should see. */
  engineWarning(gameId: string, message: string): void;
  /** Queued work for the game failed outside any one intent's outcome. */
  workFailed(gameId: string, message: string): void;
  /** A toast for the game's viewers, or for every connection when `gameId` is null. */
  status(
    gameId: string | null,
    message: string,
    tone: StatusTone,
    source: StatusSource
  ): void;
}

const silentNotifier: SessionNotifier = {
  stateChanged: () => {},
  gameRestarted: () => {},
  engineWarning: (gameId, message) =>
    console.warn("[session] engine warning", { gameId, message }),
  workFailed: (gameId, message) =>
    console.error("[session] work failed", { gameId, message }),
  status: () => {},
};

let current: SessionNotifier = silentNotifier;

export function setSessionNotifier(next: SessionNotifier): void {
  current = next;
}

/** Delegates to whichever notifier is installed when a message is sent. */
export const notifier: SessionNotifier = {
  stateChanged: (...args) => current.stateChanged(...args),
  gameRestarted: (...args) => current.gameRestarted(...args),
  engineWarning: (...args) => current.engineWarning(...args),
  workFailed: (...args) => current.workFailed(...args),
  status: (...args) => current.status(...args),
};
