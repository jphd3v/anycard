import type { GameLayout, GameView } from "../../../shared/schemas";
import type { ScoreCount } from "../presenter/scoreCount";
import type { StartOverlay } from "../presenter/startGameProgress";
import { onlyActionsLeft } from "../table/barActions";
import {
  steadyPrompt,
  turnStatus,
  type PromptMemory,
} from "../table/turnStatus";
import { useEffect, useRef } from "react";
import { useAtomValue } from "jotai";
import { statusMessageAtom } from "../state";
import { useToast } from "../hooks/useToast";
import { promptView, turnPrompt } from "../table/turnPrompt";
import { SuitText } from "./SuitText";
import { AnimatedEllipsis } from "./AnimatedEllipsis";
import { CloudOffIcon } from "./CloudIcons";
import { t } from "../i18n";
import { say } from "../i18n/gameText";

type Props = {
  view: GameView;
  /** The newest state, which `view` may still be catching up to. */
  latestView: GameView | null;
  viewerSeatId: string;
  /** The game's layout, which may name the piles. */
  layout: GameLayout | null;
  actionsDisabled: boolean;
  /** Draws the eye to the actions: a game waits for one of them. */
  attention: boolean;
  /** Only for actions that fit in the bar; more open the actions panel. */
  onAction: (actionId: string) => void;
  /** The deal: animating (skippable), or waiting for the next round. */
  deal: StartOverlay;
  onSkipDeal: () => void;
  onNextRound: () => void;
  /** A count of the scores under way, and its controls. */
  count?: ScoreCount | null;
  onCount?: CountControls;
  /** Opens the scores, offered when a round is over. */
  onScores?: () => void;
  /** Seats still open before the first deal, and how to fill them now. */
  waiting?: { players: number; onFill: () => void } | null;
  /** The connection is away: the bar says so in place of the game. */
  offline?: boolean;
};

/** What the bar's buttons do to a count of the scores. */
export type CountControls = {
  back: () => void;
  toggle: () => void;
  next: () => void;
  done: () => void;
};

/**
 * The bar under the table: whose turn it is, what you can do, and the game's
 * actions as buttons within thumb reach.
 */
export function TurnBar({
  view,
  latestView,
  viewerSeatId,
  layout,
  actionsDisabled,
  attention,
  onAction,
  deal,
  onSkipDeal,
  onNextRound,
  count = null,
  onCount,
  onScores,
  waiting = null,
  offline = false,
}: Props) {
  // Notices (a refused move, a failed save) pile up on the bar, newest
  // nearest it, each until it closes or is tapped; the prompt stays in view.
  const allNotices = useAtomValue(statusMessageAtom);
  const notices = allNotices.slice(0, 2);
  const { removeToast } = useToast();
  // A move, anyone's, moves the table on: what the notices said is past, so
  // they close then even before their time is up.
  const shownRef = useRef(allNotices);
  shownRef.current = allNotices;
  const stateVersion = view.stateVersion;
  const seenVersion = useRef(stateVersion);
  useEffect(() => {
    if (seenVersion.current === stateVersion) return;
    seenVersion.current = stateVersion;
    for (const notice of shownRef.current) {
      if (!notice.leaving) removeToast(notice.id);
    }
  }, [stateVersion, removeToast]);
  // Buttons use the newest relevant state so an old action cannot be played
  // while the table is catching up. The prompt follows the displayed turn.
  // While cards are dealt, or a round has ended, the bar says so and offers
  // to skip the deal or start the next round, in place of the game's actions.
  const worded = promptView(view, latestView, viewerSeatId);
  const promptMemory = useRef<PromptMemory>(null);
  const steady = steadyPrompt(
    view,
    viewerSeatId,
    turnPrompt(view, viewerSeatId, layout),
    promptMemory.current
  );
  promptMemory.current = steady.memory;
  const counting = !!count && !!onCount;
  const status = turnStatus({
    view,
    worded,
    viewerSeatId,
    turnPrompt: steady.text,
    offline,
    openSeats: waiting?.players ?? 0,
    count: counting ? { index: count.index, steps: count.steps.length } : null,
    dealing: deal.busy,
    roundOver: deal.mode === "next",
  });
  const { prompt, waitingForTurn, actions } = status;
  const dealing = status.phase === "dealing";
  const nextRound = status.phase === "next-round";
  const waitingFor = status.phase === "waiting" ? waiting : null;
  if (!prompt && actions.length === 0 && notices.length === 0) return null;
  const atEnd = !!count && count.index >= count.steps.length;
  // As a player steps through a count elsewhere: back, watch or pause, on,
  // and skip to its end; each button does one thing.
  const countButtons =
    counting && onCount && count.index > 0 ? (
      <>
        <button
          type="button"
          className="turn-action turn-icon"
          aria-label={t("Previous step")}
          data-testid="count-back"
          disabled={count.index <= 1}
          onClick={onCount.back}
        >
          <CountIcon shape="back" />
        </button>
        <button
          type="button"
          className="turn-action turn-watch"
          data-testid="count-play"
          onClick={onCount.toggle}
        >
          <CountIcon shape={count.playing ? "pause" : "play"} />
          {count.playing ? t("Pause") : atEnd ? t("Rewatch") : t("Watch")}
        </button>
        <button
          type="button"
          className="turn-action turn-icon"
          aria-label={t("Next step")}
          data-testid="count-next"
          disabled={atEnd}
          onClick={onCount.next}
        >
          <CountIcon shape="next" />
        </button>
        <button
          type="button"
          className={`turn-action${atEnd ? " is-primary" : ""}`}
          data-testid="count-skip"
          onClick={onCount.done}
        >
          {!atEnd && <CountIcon shape="skip" />}
          {atEnd ? t("Done") : t("Skip")}
        </button>
      </>
    ) : null;
  const dealButton = offline
    ? null
    : (countButtons ??
      (waitingFor ? (
        <button
          type="button"
          className="turn-action is-primary"
          data-testid="fill-with-bots"
          onClick={waitingFor.onFill}
        >
          {t("Fill empty seats with bots")}
        </button>
      ) : dealing ? (
        <button
          type="button"
          className="turn-action"
          aria-label={t("Skip dealing")}
          onClick={onSkipDeal}
        >
          {t("Skip")}
        </button>
      ) : nextRound ? (
        <>
          {onScores && (
            <button
              type="button"
              className="turn-action"
              data-testid="round-scores"
              onClick={onScores}
            >
              {t("Scores")}
            </button>
          )}
          <button
            type="button"
            className="turn-action is-primary"
            data-testid="next-round"
            onClick={onNextRound}
          >
            {t("Next round")}
          </button>
        </>
      ) : null));
  const isMine = view.currentPlayer === viewerSeatId;
  // When the actions are all the viewer can do, the table steps back behind
  // the bar, so the choice is not missed among cards that cannot move.
  const onlyActions = actions.length > 0 && onlyActionsLeft(worded);
  const actionButton = (cell: (typeof actions)[number]) => (
    <button
      key={cell.id}
      type="button"
      className="turn-action"
      data-testid={`bar-action:${cell.id}`}
      disabled={actionsDisabled}
      onClick={() => onAction(cell.id)}
    >
      {say(cell.label)}
    </button>
  );
  return (
    <div
      className={`turn-bar${attention ? " is-attention" : ""}${onlyActions ? " is-only-actions" : ""}${countButtons ? " is-counting" : ""}`}
      data-testid="turn-bar"
    >
      {notices.length > 0 && (
        <div className="turn-notices">
          {notices.map((notice) => (
            <button
              key={notice.id}
              type="button"
              className="table-toast"
              data-tone={notice.tone}
              data-leaving={notice.leaving || undefined}
              data-testid={
                notice.tone === "error" ? "error-message" : "status-message"
              }
              aria-live={notice.tone === "error" ? "assertive" : "polite"}
              onClick={() => removeToast(notice.id)}
            >
              <span className="table-toast-dot" aria-hidden="true" />
              <span className="table-toast-text">
                <SuitText text={say(notice.message)} />
              </span>
            </button>
          ))}
        </div>
      )}
      {prompt && (
        <p
          className={`turn-prompt${!offline && (isMine || counting || dealing || nextRound) ? " is-mine" : ""}${dealing ? " is-dealing" : ""}${offline ? " is-offline" : ""}`}
          aria-live="polite"
          data-testid={offline ? "table-offline" : undefined}
        >
          {offline ? (
            <CloudOffIcon />
          ) : (
            <span className="turn-prompt-dot" aria-hidden="true" />
          )}
          {prompt.endsWith("…") ? (
            <AnimatedEllipsis text={prompt} />
          ) : (
            <SuitText text={prompt} />
          )}
          {waitingForTurn && (
            <span className="turn-waiting-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          )}
        </p>
      )}
      {dealButton && <div className="turn-actions">{dealButton}</div>}
      {actions.length > 0 && (
        <div className="turn-actions">{actions.map(actionButton)}</div>
      )}
    </div>
  );
}

/** The count's controls drawn as media buttons are, in the table's gold. */
function CountIcon({
  shape,
}: {
  shape: "back" | "play" | "pause" | "next" | "skip";
}) {
  const paths = {
    back: "M11 6v12L3 12zM20 6v12l-8-6z",
    play: "M7 5v14l12-7z",
    pause: "M6 5h4v14H6zM14 5h4v14h-4z",
    next: "M4 6v12l8-6zM13 6v12l8-6z",
    skip: "M5 5v14l11-7zM17 5h3v14h-3z",
  };
  return (
    <svg viewBox="0 0 24 24" className="turn-count-icon" aria-hidden="true">
      <path d={paths[shape]} />
    </svg>
  );
}
