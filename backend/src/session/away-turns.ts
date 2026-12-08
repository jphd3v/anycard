import { isOver } from "../../../shared/outcome.js";
import { describeLifecycle } from "../../../shared/lifecycle.js";
import { getEvents, projectState } from "../state.js";
import { seatOccupantId } from "./presence.js";
import { refuseBotChange } from "./table-rules.js";

/**
 * A turn that waits for a person who is not at the table (they left, or lost
 * their connection) goes to a bot after a while, so the others can play on.
 * The seat stays theirs: they get it back when they return (Seating).
 */

/** How long a turn waits for a person who is away. */
export const AWAY_TURN_MS = 60_000;

const waiting = new Map<
  string,
  { key: string; timer: ReturnType<typeof setTimeout> }
>();

/** The seat to move, if a person plays it and nobody is sitting there. */
function awaySeatToMove(gameId: string): string | null {
  const state = projectState(gameId);
  if (!state || isOver(state) || describeLifecycle(state).awaitingStart) {
    return null;
  }
  const seat = state.players.find(
    (player) => player.id === state.currentPlayer
  );
  if (!seat || seat.bot || seatOccupantId(gameId, seat.id)) return null;
  // A table keeps one seat for a person; that one waits.
  if (refuseBotChange(state, { seatId: seat.id, bot: true, occupied: false })) {
    return null;
  }
  return seat.id;
}

/**
 * Looks at the game after a change: starts the wait when the turn is an away
 * seat's, and drops it when the turn moved on or the person came back. When
 * the same turn has waited `delayMs`, `handOver` gives the seat to a bot.
 */
export function watchAwayTurn(
  gameId: string,
  handOver: (gameId: string, seatId: string) => void,
  delayMs = AWAY_TURN_MS
): void {
  const seatId = awaySeatToMove(gameId);
  const key = seatId ? `${seatId}:${getEvents(gameId).length}` : null;
  const current = waiting.get(gameId);
  if (current && current.key === key) return;
  if (current) {
    clearTimeout(current.timer);
    waiting.delete(gameId);
  }
  if (!seatId || !key) return;
  const timer = setTimeout(() => {
    waiting.delete(gameId);
    const still = awaySeatToMove(gameId);
    if (still !== seatId || `${seatId}:${getEvents(gameId).length}` !== key) {
      return;
    }
    handOver(gameId, seatId);
  }, delayMs);
  // A waiting turn never keeps the process alive.
  (timer as { unref?: () => void }).unref?.();
  waiting.set(gameId, { key, timer });
}

/** Forgets the game's wait, when the table closes. */
export function stopAwayTurn(gameId: string): void {
  const current = waiting.get(gameId);
  if (!current) return;
  clearTimeout(current.timer);
  waiting.delete(gameId);
}
