import type { GameLogEntry } from "../../../shared/schemas";
import { english } from "../../../shared/phrase";
import { groupLogByTurn } from "./gameLog";

/** A time to the millisecond, for lining up a log with other reports. */
export function logTime(timestamp: string | undefined): string {
  if (!timestamp) return "--:--:--.---";
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return timestamp;
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

/**
 * The game log as plain text to paste into a report: the facts about the
 * game, the record as the player reads it, then every entry by turn with
 * its time and kind, in English.
 */
export function gameLogCopyText({
  facts,
  readable = [],
  entries,
}: {
  facts: readonly (readonly [
    label: string,
    value: string | null | undefined,
  ])[];
  readable?: readonly string[];
  entries: readonly GameLogEntry[];
}): string {
  const out: string[] = [];
  for (const [label, value] of facts) {
    if (value) out.push(`${label}: ${value}`);
  }
  if (readable.length > 0) out.push("", ...readable);
  out.push("", "Technical log");
  const turns = groupLogByTurn([...entries]);
  if (turns.length === 0) out.push("No entries.");
  for (const { turnNumber, playerId, entries: turnEntries } of turns) {
    const heading = turnNumber > 0 ? `Turn ${turnNumber}` : "Setup";
    out.push("", playerId ? `${heading} · ${playerId}` : heading);
    for (const entry of turnEntries) {
      out.push(
        `${logTime(entry.timestamp)} [${entry.kind}] ${english(entry.message)}`
      );
    }
  }
  return out.join("\n");
}
