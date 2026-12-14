import { useEffect, useState } from "react";
import type { GameOutcome, SeatStatus } from "../../../shared/schemas";
import { Overlay } from "./Overlay";
import { t } from "../i18n";
import { outcomeText } from "../table/winnerText";

interface WinnerOverlayProps {
  outcome: GameOutcome | null;
  /** The name the game gave its result, when it gave one. */
  winner: string | null;
  winnerLabel?: string;
  seats: SeatStatus[];
  /** The viewer's seat, named "You" when it is the one announced. */
  viewerSeatId?: string | null;
  onRestart: () => void;
  onExit: () => void;
  onMinimizedChange?: (isMinimized: boolean) => void;
}

export function WinnerOverlay({
  outcome,
  winner,
  winnerLabel: winnerLabelProp,
  seats,
  viewerSeatId,
  onRestart,
  onExit,
  onMinimizedChange,
}: WinnerOverlayProps) {
  const [isMinimized, setIsMinimized] = useState(false);
  useEffect(() => {
    onMinimizedChange?.(Boolean(outcome) && isMinimized);
  }, [isMinimized, onMinimizedChange, outcome]);

  if (!outcome) return null;

  const { name: winnerName, label } = outcomeText(
    outcome,
    winner,
    winnerLabelProp,
    seats,
    viewerSeatId
  );

  return (
    <Overlay
      translucent={true}
      blurred={false}
      aria-label={t("Game finished")}
      className={`result-layer items-end justify-center${isMinimized ? " pointer-events-none" : ""}`}
      lockScroll={!isMinimized}
    >
      {isMinimized ? (
        <button
          onClick={() => setIsMinimized(false)}
          className="menu-card pointer-events-auto flex min-h-11 items-center gap-2 px-4 py-2 shadow-floating"
        >
          <span className="text-[0.9375rem] font-semibold text-ink">
            {label}: {winnerName}
          </span>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth={2.5}
            stroke="currentColor"
            className="w-4 h-4"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M4.5 15.75l7.5-7.5 7.5 7.5"
            />
          </svg>
        </button>
      ) : (
        <div className="menu-card relative max-h-full w-full max-w-3xl overflow-y-auto p-4 shadow-floating">
          <button
            onClick={() => setIsMinimized(true)}
            className="menu-sheet-close absolute right-3 top-3"
            title={t("Minimize")}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
              className="w-6 h-6"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M19.5 8.25l-7.5 7.5-7.5-7.5"
              />
            </svg>
          </button>

          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:pr-14">
            <div className="min-w-0 pr-12 [overflow-wrap:anywhere] sm:pr-0">
              <div className="font-serif-display text-[1.375rem] text-ink">
                {label}: {winnerName}
              </div>
              <div className="text-[0.9375rem] text-ink-muted">
                {t("This hand is finished. What would you like to do next?")}
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                data-testid="reset-game"
                onClick={onRestart}
                className="menu-button-gold"
              >
                {t("Restart")}
              </button>
              <button
                type="button"
                onClick={onExit}
                className="button-base button-secondary min-h-12 px-5 text-[1rem] text-ink sm:whitespace-nowrap"
              >
                {t("Back to Home")}
              </button>
            </div>
          </div>
        </div>
      )}
    </Overlay>
  );
}
