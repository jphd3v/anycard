/**
 * Where a game is in its deal/round cycle, derived from the conventional
 * `rulesState` fields rule modules use (`hasDealt`, `dealNumber`,
 * `roundNumber`, `handNumber`, and per-seat score maps). Backend and frontend
 * both read this instead of probing `rulesState` themselves, so the
 * convention lives in one place (see ARCHITECTURE.md §11.1). It takes the
 * rules state rather than a server-sent flag because clients replay
 * `set-rules-state` events locally while animating.
 */
export type GameLifecycle = {
  hasDealt: boolean;
  /** The rules state explicitly says the table is waiting for start-game. */
  awaitingStart: boolean;
  /** A later deal, round or hand of a match that has already scored. */
  isContinuation: boolean;
};

export function describeLifecycle(source: {
  rulesState?: unknown;
}): GameLifecycle {
  const rulesState =
    source.rulesState && typeof source.rulesState === "object"
      ? (source.rulesState as Record<string, unknown>)
      : null;
  if (!rulesState) {
    return {
      hasDealt: false,
      awaitingStart: false,
      isContinuation: false,
    };
  }

  return {
    hasDealt: rulesState.hasDealt === true,
    awaitingStart: rulesState.hasDealt === false,
    isContinuation:
      (isNumber(rulesState.dealNumber) && rulesState.dealNumber > 0) ||
      (isNumber(rulesState.roundNumber) && rulesState.roundNumber > 1) ||
      (isNumber(rulesState.handNumber) && rulesState.handNumber > 1) ||
      hasNonZeroNumbers(rulesState.scores) ||
      hasNonZeroNumbers(rulesState.gameScore) ||
      hasNonZeroNumbers(rulesState.lastHandScore),
  };
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function hasNonZeroNumbers(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return Object.values(value as Record<string, unknown>).some(
    (entry) => isNumber(entry) && entry !== 0
  );
}
