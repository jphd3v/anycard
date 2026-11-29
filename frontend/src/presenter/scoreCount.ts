import type { Text } from "../../../shared/phrase";
import type {
  AnnounceAnchor,
  GameView,
  ViewEventPayload,
} from "../../../shared/schemas";
import type { PresenterClock } from "./ports";

/**
 * Scores a move gives in parts (Cribbage's hands and crib), shown one at a
 * time, each by its cards, so none is missed; it plays on its own and can
 * be paused, stepped back and forth, or finished.
 */
export type ScoreCount = {
  steps: { label: Text; anchor?: AnnounceAnchor }[];
  /** The step shown, from 1. */
  index: number;
  playing: boolean;
};

/** How long a count shows each step while it plays. */
export const COUNT_STEP_MS = 2800;

type ScoreEvent = Extract<ViewEventPayload, { type: "announce" }>;

const isScore = (event: ViewEventPayload): event is ScoreEvent =>
  event.type === "announce" && event.announceKind === "score";

/**
 * Splits a payload's score announcements off as count steps when there are
 * two or more; otherwise the payload stays as it is and there are no steps.
 */
export function takeScoreSteps(payload: GameView): {
  payload: GameView;
  steps: ScoreCount["steps"] | null;
} {
  const events = payload.lastViewEvents ?? [];
  const scores = events.filter(isScore);
  if (scores.length < 2) return { payload, steps: null };
  return {
    payload: {
      ...payload,
      lastViewEvents: events.filter(
        (event) => !scores.includes(event as never)
      ),
    },
    steps: scores.map((event) => ({ label: event.text, anchor: event.anchor })),
  };
}

/** The count's next step, or null past the last: the count is done. */
export function countNext(count: ScoreCount): ScoreCount | null {
  if (count.index >= count.steps.length) return null;
  return { ...count, index: count.index + 1, playing: false };
}

/** The count's previous step; the first stays. */
export function countBack(count: ScoreCount): ScoreCount {
  if (count.index <= 1) return count;
  return { ...count, index: count.index - 1, playing: false };
}

/** Plays the count on from here, or pauses it; at its end, from the start. */
export function countToggle(count: ScoreCount): ScoreCount {
  if (count.playing) return { ...count, playing: false };
  if (count.index >= count.steps.length) {
    return { ...count, index: 1, playing: true };
  }
  return { ...count, playing: true };
}

/**
 * The count under way. A payload's scores in parts become a count as soon as
 * the payload is taken, with no step shown, so nothing else shows the scores
 * while the move's cards still travel; the first step shows once the payload
 * has been shown.
 */
export function createScoreCount(options: {
  clock: PresenterClock;
  onChange: () => void;
}) {
  const { clock, onChange } = options;
  let count: ScoreCount | null = null;
  /** A count taken from the payload being shown, started once it is. */
  let pending: ScoreCount["steps"] | null = null;
  let stepTimer: number | null = null;

  const clearStepTimer = () => {
    if (stepTimer !== null) {
      clock.clearTimeout(stepTimer);
      stepTimer = null;
    }
  };

  const set = (next: ScoreCount | null) => {
    clearStepTimer();
    count = next;
    if (count?.playing && count.index < count.steps.length) {
      stepTimer = clock.setTimeout(() => {
        stepTimer = null;
        if (count) set({ ...count, index: count.index + 1 });
      }, COUNT_STEP_MS);
    } else if (count?.playing) {
      count = { ...count, playing: false };
    }
    onChange();
  };

  return {
    current: () => count,

    /** Takes a payload's scores in parts off it as a count. */
    take(payload: GameView): GameView {
      // A new deal ends a count still shown.
      if (count && payload.lastAction?.action === "start-game") set(null);
      const taken = takeScoreSteps(payload);
      if (!taken.steps) return payload;
      pending = taken.steps;
      set({ steps: pending, index: 0, playing: false });
      return taken.payload;
    },

    /** The payload the count came from is shown: its first step stands until the player steps or watches on. */
    showPending() {
      if (!pending) return;
      const steps = pending;
      pending = null;
      set({ steps, index: 1, playing: false });
    },

    next() {
      if (count) set(countNext(count));
    },

    back() {
      if (count && count.index > 1) set(countBack(count));
    },

    toggle() {
      if (count) set(countToggle(count));
    },

    done() {
      set(null);
    },

    dispose() {
      clearStepTimer();
      count = null;
    },
  };
}
