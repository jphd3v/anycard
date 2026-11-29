import { isOver } from "../../../shared/outcome";
import type { GameView, ViewEventPayload } from "../../../shared/schemas";
import { describeLifecycle } from "../../../shared/lifecycle";
import type { PresenterClock } from "./ports";

export type StartGameKind = "first" | "next";

export type StartOverlay = {
  /** Which start prompt the table shows; it stays up while its deal animates. */
  mode: StartGameKind | "hidden";
  /** A start was requested or its deal is animating, so the prompt offers skipping instead. */
  busy: boolean;
};

export type StartGameProgress = {
  isPending: boolean;
  isAnimating: boolean;
  /** The prompt the request came from; null when another seat started the deal. */
  pendingKind: StartGameKind | null;
};

export const NO_START_GAME: StartGameProgress = {
  isPending: false,
  isAnimating: false,
  pendingKind: null,
};

export const START_GAME_PENDING_TIMEOUT_MS = 10000;

/**
 * Whether `events` deal cards: four or more from one pile into the hands
 * of two or more seats. One hand taking several (a discard pile picked up)
 * is not a deal.
 */
export function dealsCards(
  view: GameView,
  events: readonly ViewEventPayload[]
) {
  const dealt = new Map<string, { cards: number; hands: Set<string> }>();
  for (const event of events) {
    if (event.type !== "move-cards") continue;
    const to = view.piles.find((pile) => pile.id === event.toPileId);
    if (to?.role !== "hand") continue;
    const from = dealt.get(event.fromPileId) ?? { cards: 0, hands: new Set() };
    from.cards += event.cardIds.length;
    from.hands.add(event.toPileId);
    dealt.set(event.fromPileId, from);
  }
  return [...dealt.values()].some(
    (from) => from.cards >= 4 && from.hands.size >= 2
  );
}

export function deriveStartOverlay(
  view: GameView | null,
  progress: StartGameProgress
): StartOverlay {
  const busy = progress.isPending || progress.isAnimating;
  if (!view?.gameId || isOver(view)) return { mode: "hidden", busy };
  const { hasDealt, isContinuation } = describeLifecycle(view);
  if (hasDealt && !progress.isAnimating) return { mode: "hidden", busy };
  const mode =
    busy && progress.pendingKind
      ? progress.pendingKind
      : isContinuation
        ? "next"
        : "first";
  return { mode, busy };
}

/**
 * Where the table is with starting a deal: a start the viewer asked for and
 * is waiting on (given up after a timeout), a deal animating, and a start to
 * send once a restarted game arrives.
 */
export function createStartGameProgress(options: {
  clock: PresenterClock;
  onChange: () => void;
}) {
  const { clock, onChange } = options;
  let progress = NO_START_GAME;
  /** The action whose deal is showing; its end stops the animation. */
  let dealActionId: string | null = null;
  /** Sends start-game once a restarted game arrives; see `receive`. */
  let startAfterReset: (() => void) | null = null;
  let pendingTimer: number | null = null;

  const clearPendingTimer = () => {
    if (pendingTimer !== null) {
      clock.clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  const update = (patch: Partial<StartGameProgress>) => {
    progress = { ...progress, ...patch };
    onChange();
  };

  const markPending = (kind: StartGameKind) => {
    clearPendingTimer();
    pendingTimer = clock.setTimeout(() => {
      pendingTimer = null;
      update({ isPending: false });
    }, START_GAME_PENDING_TIMEOUT_MS);
    update({ isPending: true, pendingKind: kind });
  };

  return {
    current: () => progress,

    /** Whether the deal of `actionId` is the one already showing. */
    isShowing: (actionId: string | undefined) => dealActionId === actionId,

    /** The local player asked to deal; the prompt stays busy until the deal arrives or times out. */
    markPending,

    /**
     * A deal arrived and starts animating. A start-game action also ends the
     * wait for the start the viewer asked for.
     */
    beginDeal(actionId: string | undefined, isStartGame: boolean) {
      if (isStartGame) {
        clearPendingTimer();
        update({ isPending: false, isAnimating: true });
      } else {
        update({ isAnimating: true });
      }
      dealActionId = actionId ?? null;
    },

    /** The deal of `actionId` finished showing. */
    finishDeal(actionId: string | undefined): boolean {
      if (dealActionId !== actionId) return false;
      update({ isAnimating: false, pendingKind: null });
      return true;
    },

    /** Deal the first hand of a just-restarted game; `start` sends the start-game intent. */
    startAfterRestart(start: () => void) {
      markPending("first");
      startAfterReset = start;
    },

    /**
     * The server applies a reset asynchronously, so a start sent before it
     * lands would reach the old, dealt game and be refused. Deal once the
     * reset game, not yet dealt, has arrived.
     */
    receive(payload: GameView) {
      if (startAfterReset && !describeLifecycle(payload).hasDealt) {
        const start = startAfterReset;
        startAfterReset = null;
        start();
      }
    },

    /** The server rejected a command: stop waiting for a start. */
    cancel() {
      clearPendingTimer();
      update({ isPending: false, pendingKind: null });
    },

    /** Forget start-game progress, e.g. when leaving the game. */
    clear() {
      clearPendingTimer();
      startAfterReset = null;
      dealActionId = null;
      update(NO_START_GAME);
    },

    dispose() {
      clearPendingTimer();
      startAfterReset = null;
    },
  };
}
