import { isOver } from "../../../shared/outcome.js";
import type {
  ActiveGameSummary,
  GamePersistenceSummary,
  GameState,
  GameSummary,
} from "../../../shared/schemas.js";
import {
  closeGame,
  getAllGameIds,
  isGameStoreFull,
  lastChangedAt,
  onGameClosed,
  projectState,
  trimFinishedGamesNow,
} from "../state.js";
import { generateGameId } from "../util/game-id.js";
import { forget as forgetSeatHolders } from "./seat-holders.js";
import { clearDeadlockAssertForGame } from "../deadlock-detection.js";
import { forgetGameWork } from "./intent-pipeline.js";
import { describeLifecycle } from "../../../shared/lifecycle.js";
import { evictGame, hasConnectedHumans, isSeatOccupied } from "./presence.js";
import { createGame } from "./table-rules.js";

/**
 * A table is a game as the family finds it: its seats, where it was saved and
 * how far it got. This module creates tables and owns every per-game cache
 * outside state.ts, so that a game leaving memory (closed or trimmed after
 * finishing) clears all of them in one place.
 */

const NO_HUMAN_CLOSE_DELAY_MS = 15 * 60 * 1000;

const persistenceByGameId = new Map<string, GamePersistenceSummary>();
const pendingCloseTimers = new Map<string, ReturnType<typeof setTimeout>>();

type TableClosedListener = (gameId: string) => void;
let tableClosedListener: TableClosedListener | null = null;

/** Called whenever a game leaves memory, after its connections were dropped. */
export function onTableClosed(listener: TableClosedListener): void {
  tableClosedListener = listener;
}

function forgetTable(gameId: string): void {
  clearPendingClose(gameId);
  persistenceByGameId.delete(gameId);
  forgetSeatHolders(gameId);
  clearDeadlockAssertForGame(gameId);
  forgetGameWork(gameId);
  evictGame(gameId);
  tableClosedListener?.(gameId);
}

onGameClosed(forgetTable);

function isValidIsoDatetime(value: string | undefined): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function setPersistenceSummary(
  gameId: string,
  update: GamePersistenceSummary
): void {
  const next = { ...persistenceByGameId.get(gameId) };
  if (isValidIsoDatetime(update.persistedAt)) {
    next.persistedAt = update.persistedAt;
  }
  if (isValidIsoDatetime(update.hydratedAt)) {
    next.hydratedAt = update.hydratedAt;
  }
  persistenceByGameId.set(gameId, next);
}

export function getPersistenceSummary(
  gameId: string
): GamePersistenceSummary | undefined {
  const summary = persistenceByGameId.get(gameId);
  return summary ? { ...summary } : undefined;
}

export function getPersistenceMetadata(
  gameId: string
): Record<string, string> | undefined {
  const summary = getPersistenceSummary(gameId);
  if (!summary) return undefined;
  const metadata: Record<string, string> = {};
  if (summary.persistedAt) metadata.savePersistedAt = summary.persistedAt;
  if (summary.hydratedAt) metadata.saveHydratedAt = summary.hydratedAt;
  return metadata;
}

export function noteGameSaved(gameId: string, savedAt: string): void {
  setPersistenceSummary(gameId, { persistedAt: savedAt });
}

export function noteGameRestored(gameId: string): void {
  setPersistenceSummary(gameId, { hydratedAt: new Date().toISOString() });
}

export type CreateTableResult =
  | { ok: true; gameId: string; state: GameState }
  | { ok: false; reason: "capacity"; message: string };

export function createTable(
  rulesId: string,
  seed: string | undefined,
  gameId: string = generateGameId()
): CreateTableResult {
  let state: GameState;
  makeRoomForGame();
  try {
    state = createGame(rulesId, seed, gameId);
  } catch (error) {
    if (error instanceof Error && error.message.includes("Max active games")) {
      return { ok: false, reason: "capacity", message: error.message };
    }
    throw error;
  }
  return { ok: true, gameId: state.gameId, state };
}

/**
 * At the active-game limit, closes the game nobody is at that has been left
 * alone longest, so a new or restored game fits. Its save keeps it.
 */
export function makeRoomForGame(): void {
  if (!isGameStoreFull()) return;
  const [idlest] = getAllGameIds()
    .filter((gameId) => !hasConnectedHumans(gameId))
    .sort((a, b) => lastChangedAt(a) - lastChangedAt(b));
  if (idlest) closeTable(idlest);
}

/**
 * Removes a game from memory. Connected clients are told through the
 * `onTableClosed` listener. Returns false for unknown games.
 */
export function closeTable(gameId: string): boolean {
  clearPendingClose(gameId);
  if (!projectState(gameId)) return false;
  return closeGame(gameId);
}

function clearPendingClose(gameId: string): void {
  const timer = pendingCloseTimers.get(gameId);
  if (!timer) return;
  clearTimeout(timer);
  pendingCloseTimers.delete(gameId);
}

/** Someone is back in the game, so an abandoned-game close no longer applies. */
export function cancelAbandonedClose(gameId: string): void {
  clearPendingClose(gameId);
}

function isAbandonedAndFinished(gameId: string): boolean {
  const state = projectState(gameId);
  if (!state || hasConnectedHumans(gameId)) return false;
  // Keep abandoned unfinished games available for later resume.
  return isOver(state);
}

/**
 * Finished games nobody is looking at close after a grace period, so players
 * who reconnect in time keep the final table.
 */
export function scheduleCloseIfAbandoned(gameId: string): void {
  if (!isAbandonedAndFinished(gameId)) {
    clearPendingClose(gameId);
    return;
  }
  if (pendingCloseTimers.has(gameId)) return;

  const timer = setTimeout(() => {
    pendingCloseTimers.delete(gameId);
    if (isAbandonedAndFinished(gameId)) closeTable(gameId);
  }, NO_HUMAN_CLOSE_DELAY_MS);
  pendingCloseTimers.set(gameId, timer);
}

function summarize(gameId: string, state: GameState): ActiveGameSummary {
  const hasWinner = isOver(state);
  const { hasDealt } = describeLifecycle(state);

  return {
    gameId,
    rulesId: state.rulesId,
    numSeats: state.players.length,
    numOccupiedSeats: state.players.filter((seat) =>
      isSeatOccupied(gameId, seat)
    ).length,
    hasWinner,
    status: hasWinner ? "finished" : hasDealt ? "playing" : "waiting",
    currentPlayer: hasWinner || !hasDealt ? null : state.currentPlayer,
    persistence: getPersistenceSummary(gameId),
  };
}

export function getGameSummary(gameId: string): GameSummary | null {
  const state = projectState(gameId);
  if (!state) return null;
  return {
    ...summarize(gameId, state),
    gameName: state.gameName,
    players: state.players.map((seat) => ({
      id: seat.id,
      name: seat.name,
      occupied: isSeatOccupied(gameId, seat),
    })),
    seed: state.seed,
  };
}

export function getActiveGameSummaries(): ActiveGameSummary[] {
  trimFinishedGamesNow();
  const summaries: ActiveGameSummary[] = [];
  for (const gameId of getAllGameIds()) {
    const state = projectState(gameId);
    if (state) summaries.push(summarize(gameId, state));
  }
  return summaries;
}
