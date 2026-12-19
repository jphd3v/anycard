import type { GameLayout } from "../../../shared/schemas";

/** Time source and scheduler. The browser adapter wraps `window`; tests use a fake. */
export type PresenterClock = {
  now(): number;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
  requestFrame(callback: () => void): void;
};

export type TransitionHandle = {
  finished: Promise<unknown>;
  skip?: () => void;
};

export type CardMotion =
  "gather" | "play-card" | "deal" | "receive-card" | "place-packet";

/**
 * A transition's kind: how its cards move. `linger` takes away cards that
 * have just landed, setting off slowly so the table can still be read.
 */
export type TransitionType = CardMotion | "linger";

/**
 * Runs one DOM update as an animated transition.
 * `start` returns null when the transition could not start; the update has
 * not been applied in that case.
 */
export type TransitionRunner = {
  isAvailable(): boolean;
  start(update: () => void, type?: TransitionType): TransitionHandle | null;
};

export type TableSound =
  | "shuffle"
  | "deal"
  | "lift"
  | "tuck"
  | "land"
  | "flip"
  | "sweep"
  | "packet"
  | "turn"
  | "action"
  | "round"
  | "win"
  | "finish";

export type PresenterEffects = {
  playSound(sound: TableSound): void;
  stopSounds(): void;
  setTransitionDuration(ms: number): void;
  getFlipPauseMs(): number;
  /** The viewer asked for reduced motion, so cards do not visibly travel. */
  reducedMotion(): boolean;
  /** A new game's first deal started; the game and AI logs belong to the previous game. */
  clearLogs(): void;
};

/** Values owned elsewhere in the app that the presenter reads when a payload is processed. */
export type PresenterContext = {
  layout: GameLayout | null;
  pileSortSelections: Record<string, string>;
  playerId: string | null;
  isModalOverlayOpen: boolean;
  /**
   * Piles the table draws though the layout places none of them, such as
   * won cards a phone keeps out of sight at their seat. Cards moving to or
   * from them travel there rather than to the header.
   */
  drawnOffLayoutPileIds?: ReadonlySet<string>;
  /**
   * Piles drawn out of sight at a seat. The cards that stay in one are not
   * animated as it changes: an animated card escapes the clipping, so the
   * seat would show cards it hides.
   */
  outOfSightPileIds?: ReadonlySet<string>;
  /** Deals land at once, as if Skip were pressed as they begin. */
  skipDeals?: boolean;
};
