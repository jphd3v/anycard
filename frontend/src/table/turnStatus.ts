import { isOver } from "../../../shared/outcome";
import type { ActionCell, GameView } from "../../../shared/schemas";
import { t } from "../i18n";
import { actionsFitInBar, enabledActions } from "./barActions";

/**
 * What the bar under the table says and offers. The table's phase comes in
 * order of precedence: a count of the scores, the deal, open seats waiting
 * for players, the end of a round, and only then the turn itself. The
 * connection being away overrides what the bar says, whatever the phase. The
 * game's actions show only for the turn, and only when they fit in the bar.
 */

export type TablePhase =
  "counting" | "dealing" | "waiting" | "next-round" | "turn";

export type TurnStatus = {
  phase: TablePhase;
  prompt: string | null;
  /** Someone else is to play, and the bar shows it waits for them. */
  waitingForTurn: boolean;
  /** The game's actions as bar buttons. */
  actions: ActionCell[];
};

export function turnStatus(input: {
  /** The shown state, which the prompt follows. */
  view: GameView;
  /** The newest state the buttons follow, so no old action is played. */
  worded: GameView | null;
  viewerSeatId: string;
  /** The turn's own prompt, from the shown state. */
  turnPrompt: string | null;
  offline: boolean;
  /** Seats still open before the first deal. */
  openSeats: number;
  /** A count of the scores the viewer steps through, if one is under way. */
  count: { index: number; steps: number } | null;
  dealing: boolean;
  roundOver: boolean;
}): TurnStatus {
  const { view, viewerSeatId, count, offline } = input;
  const phase: TablePhase = count
    ? "counting"
    : input.dealing
      ? "dealing"
      : input.openSeats > 0
        ? "waiting"
        : input.roundOver
          ? "next-round"
          : "turn";
  const prompt = offline
    ? t("Reconnecting…")
    : phase === "waiting"
      ? input.openSeats === 1
        ? t("Waiting for 1 player")
        : t("Waiting for {n} players", { n: input.openSeats })
      : phase === "counting"
        ? count!.index === 0
          ? t("The count")
          : t("The count · {n} of {total}", {
              n: count!.index,
              total: count!.steps,
            })
        : phase === "dealing"
          ? t("Dealing…")
          : phase === "next-round"
            ? t("The round is over")
            : input.turnPrompt;
  const onTurn = !offline && phase === "turn";
  return {
    phase,
    prompt,
    waitingForTurn:
      onTurn &&
      !isOver(view) &&
      !!view.currentPlayer &&
      view.currentPlayer !== viewerSeatId,
    actions:
      onTurn && actionsFitInBar(input.worded)
        ? enabledActions(input.worded)
        : [],
  };
}

/** The prompt last shown for a state of the viewer's turn. */
export type PromptMemory = {
  gameId: string;
  version: number | undefined;
  player: string | null;
  text: string | null;
} | null;

/**
 * The turn's prompt as the bar shows it. On the viewer's turn, while its
 * legal intents are hidden as the table animates, the prompt worded for the
 * same state stays, so it does not flicker; any other state is remembered.
 */
export function steadyPrompt(
  view: GameView,
  viewerSeatId: string,
  prompt: string | null,
  memory: PromptMemory
): { text: string | null; memory: PromptMemory } {
  if (
    view.currentPlayer === viewerSeatId &&
    !view.legalIntents?.length &&
    memory?.gameId === view.gameId &&
    memory.version === view.stateVersion &&
    memory.player === view.currentPlayer
  ) {
    return { text: memory.text, memory };
  }
  return {
    text: prompt,
    memory: {
      gameId: view.gameId,
      version: view.stateVersion,
      player: view.currentPlayer,
      text: prompt,
    },
  };
}
