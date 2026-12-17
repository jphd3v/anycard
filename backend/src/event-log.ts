import type { GameEvent } from "../../shared/schemas.js";

/**
 * The latest events of a game's log and how many events the whole log has.
 * Play reads only the count and the end of the log, so a host that doesn't
 * keep the whole log passes a window instead; `trimLogTail` says how much of
 * the end to keep.
 */
export type LogWindow = { count: number; tail: readonly GameEvent[] };

/** A game's event log as play reads it: the whole log, or a window on it. */
export type EventLog = readonly GameEvent[] | LogWindow;

export function logWindow(log: EventLog): LogWindow {
  return isWindow(log) ? log : { count: log.length, tail: log };
}

export function logCount(log: EventLog): number {
  return isWindow(log) ? log.count : log.length;
}

/** The log with `added` after its events, in the form it came in. */
export function appendToLog(
  log: EventLog,
  added: readonly GameEvent[]
): EventLog {
  if (!isWindow(log)) return [...log, ...added];
  return { count: log.count + added.length, tail: [...log.tail, ...added] };
}

/** How many of the latest events play reads as recent events. */
export const RECENT_EVENT_COUNT = 10;

/**
 * The shortest end of a log that play reads the same as the whole log: the
 * recent events, and the current turn back to where it passed from another
 * seat, as a bot checks whether a move undoes its own.
 */
export function trimLogTail(tail: readonly GameEvent[]): GameEvent[] {
  let turnSeat: string | null | undefined;
  for (let index = tail.length - 1; index >= 0; index -= 1) {
    const event = tail[index];
    if (event.type !== "set-current-player") continue;
    if (turnSeat === undefined) turnSeat = event.player;
    else if (event.player !== turnSeat)
      return tail.slice(
        Math.min(index, Math.max(0, tail.length - RECENT_EVENT_COUNT))
      );
  }
  // The turn began before this tail, so all of it stays.
  return [...tail];
}

function isWindow(log: EventLog): log is LogWindow {
  return !Array.isArray(log);
}
