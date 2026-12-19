import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useStore, type WritableAtom } from "jotai";
import type { GameLayout, GameView } from "../../../shared/schemas";
import {
  fatalErrorAtom,
  highlightedActionIdAtom,
  highlightedActionLabelAtom,
  highlightedScoreboardCellsAtom,
  pileSortSelectionsAtom,
  skipDealsAtom,
} from "../state";
import {
  createViewPresenter,
  type PresenterFrame,
  type ViewPresenter,
} from "../presenter/viewPresenter";
import type { PresenterClock, PresenterEffects } from "../presenter/ports";
import { sfx } from "../utils/audio";
import { createGameLog } from "../session/gameLog";
import { atomGameLogStore } from "../session/useGameLog";
import { serverConnection } from "../connection/connection";
import { getCardFlipDurationMs } from "../utils/animationTimings";
import { browserTransitions } from "../utils/viewTransition";
import {
  movingCardIdsAtom,
  presentedViewAtom,
  transitionCardIdsAtom,
} from "../presenter/presented";
import { createTableLink, type TableLink } from "../presenter/tableLink";

const browserClock: PresenterClock = {
  now: () => performance.now(),
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => window.clearTimeout(handle),
  requestFrame: (callback) => {
    window.requestAnimationFrame(() => callback());
  },
};

const browserEffects: Omit<PresenterEffects, "clearLogs"> = {
  playSound: (sound) => sfx.play(sound),
  stopSounds: () => sfx.stop(),
  setTransitionDuration: (ms) =>
    document.documentElement.style.setProperty(
      "--transition-duration",
      `${ms}ms`
    ),
  getFlipPauseMs: getCardFlipDurationMs,
  reducedMotion: () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches,
};

/**
 * What the table's components read from a frame as props; App re-renders only
 * when one of these changes, which keeps animation steps cheap.
 */
export type Presentation = Pick<
  PresenterFrame,
  | "headerTransitionCards"
  | "startOverlay"
  | "highlightedWidget"
  | "floating"
  | "settled"
  | "latestView"
  | "count"
> & {
  /** The view a deal in progress deals from; null while nothing is dealing. */
  dealView: GameView | null;
};

const PROP_FIELDS = [
  "headerTransitionCards",
  "startOverlay",
  "highlightedWidget",
  "floating",
  "settled",
  "latestView",
  "count",
] as const satisfies readonly (keyof PresenterFrame)[];

const pickPresentation = (frame: PresenterFrame): Presentation => ({
  headerTransitionCards: frame.headerTransitionCards,
  startOverlay: frame.startOverlay,
  highlightedWidget: frame.highlightedWidget,
  floating: frame.floating,
  settled: frame.settled,
  latestView: frame.latestView,
  count: frame.count,
  dealView: frame.startOverlay.busy ? frame.latestView : null,
});

/** A frame field the board's components read from an atom, written when it changes. */
const mirror = <K extends keyof PresenterFrame>(
  field: K,
  atom: WritableAtom<unknown, [PresenterFrame[K]], void>
) => ({
  field,
  write: (store: ReturnType<typeof useStore>, frame: PresenterFrame) =>
    store.set(atom, frame[field]),
});

const MIRRORS = [
  mirror("view", presentedViewAtom),
  mirror("transitionCardIds", transitionCardIdsAtom),
  mirror("movingCardIds", movingCardIdsAtom),
  mirror("fatalError", fatalErrorAtom),
  mirror("highlightedActionId", highlightedActionIdAtom),
  mirror("highlightedActionLabel", highlightedActionLabelAtom),
  mirror("highlightedScoreboardCells", highlightedScoreboardCellsAtom),
];

type PresenterInputs = {
  gameId: string | null;
  layout: GameLayout | null;
  playerId: string | null;
  isModalOverlayOpen: boolean;
};

/**
 * Owns the app's view presenter and the rules around it: its frames reach the
 * atoms and props above, cards still travelling land at once when a menu
 * opens over them, and a game's leftover cues, start overlay and highlights
 * are cleared when the game changes or ends.
 */
export function useViewPresenter(inputs: PresenterInputs): {
  presenter: ViewPresenter;
  presentation: Presentation;
  /** Where the drawn table reports which piles it draws (`TableLinkContext`). */
  tableLink: TableLink;
} {
  const store = useStore();
  const inputsRef = useRef(inputs);
  useEffect(() => {
    inputsRef.current = inputs;
  });

  const [presentation, setPresentation] = useState<Presentation | null>(null);
  const [tableLink] = useState(createTableLink);
  const [presenter] = useState(() => {
    let written: PresenterFrame | null = null;
    const write = (frame: PresenterFrame) => {
      const prev = written;
      written = frame;
      for (const { field, write: mirrorField } of MIRRORS) {
        if (prev?.[field] !== frame[field]) mirrorField(store, frame);
      }
      if (!prev || PROP_FIELDS.some((field) => prev[field] !== frame[field])) {
        setPresentation(pickPresentation(frame));
      }
    };

    return createViewPresenter({
      clock: browserClock,
      transitions: browserTransitions,
      effects: {
        ...browserEffects,
        clearLogs: () =>
          createGameLog({
            connection: serverConnection,
            store: atomGameLogStore(store),
          }).clear(),
      },
      getContext: () => ({
        ...inputsRef.current,
        pileSortSelections: store.get(pileSortSelectionsAtom),
        ...tableLink.facts(),
        skipDeals: store.get(skipDealsAtom),
      }),
      render: (frame, { sync }) => {
        if (sync) {
          flushSync(() => write(frame));
        } else {
          write(frame);
        }
      },
    });
  });

  useEffect(() => () => presenter.dispose(), [presenter]);

  // Travelling cards are drawn above the whole page, menus included, so cards
  // still on their way when a menu opens land at once.
  const { gameId, isModalOverlayOpen } = inputs;
  useEffect(() => {
    if (isModalOverlayOpen && !presenter.getFrame().settled) {
      presenter.requestSkip();
    }
  }, [isModalOverlayOpen, presenter]);

  const previousGameId = useRef(gameId);
  useEffect(() => {
    if (!gameId) presenter.clearStartGame();
    if (previousGameId.current !== gameId) presenter.clearDecorations();
    previousGameId.current = gameId;
  }, [gameId, presenter]);

  return {
    presenter,
    presentation: presentation ?? pickPresentation(presenter.getFrame()),
    tableLink,
  };
}
