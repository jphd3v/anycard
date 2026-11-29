import type { GameOutcome } from "./schemas.js";

/**
 * How a finished game ended, read from one place by the engine, bots, the game
 * log and the end sheet. `winner` on a state or view is what the table names
 * (a seat, a team, text); it is null both while a game runs and when it ends
 * in a tie, so nothing asks it whether a game is over. Games recorded before
 * `outcome` existed carry only the `set-winner` event's `winner`; `outcomeOf`
 * reads those as they always meant.
 */

type OutcomeSource = {
  outcome?: GameOutcome | null;
  winner?: string | null;
};

const TIE_NAMES = /^(DRAW|Tie at \d+)$/;

/** What a `set-winner` event without an explicit outcome has always meant. */
export function outcomeOfWinnerName(winner: string | null): GameOutcome {
  if (winner === null || TIE_NAMES.test(winner)) return { kind: "tie" };
  return { kind: "won", winners: [winner] };
}

/** The outcome of a state or view, or null while the game is still on. */
export function outcomeOf(source: OutcomeSource): GameOutcome | null {
  if (source.outcome) return source.outcome;
  if (source.winner != null) return outcomeOfWinnerName(source.winner);
  return null;
}

export function isOver(source: OutcomeSource): boolean {
  return outcomeOf(source) !== null;
}

/** The names the table gives the result: who won, or who lost. Empty for a tie. */
export function outcomeNames(outcome: GameOutcome): string[] {
  switch (outcome.kind) {
    case "won":
      return outcome.winners;
    case "lost":
      return outcome.losers;
    case "tie":
      return [];
  }
}

export type SeatResult = "win" | "loss" | "tie" | "unknown";

/**
 * How `seat` fared. A name that is no seat (a team label such as "NS") leaves
 * the seat "unknown", so the caller can fall back to the game's own reckoning.
 */
export function seatResult(
  outcome: GameOutcome,
  seat: string,
  seats: readonly string[]
): SeatResult {
  if (outcome.kind === "tie") return "tie";
  const names = outcomeNames(outcome);
  if (names.includes(seat)) return outcome.kind === "won" ? "win" : "loss";
  if (!names.every((name) => seats.includes(name))) return "unknown";
  return outcome.kind === "won" ? "loss" : "win";
}
