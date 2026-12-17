import { outcomeOf } from "../../../shared/outcome";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type {
  GameLayout,
  GameView,
  SeatStatus,
  SeatView,
} from "../../../shared/schemas";
import { GameHUD } from "./GameHUD";
import { TurnBar } from "./TurnBar";
import { playersWaitedFor } from "../table/waiting";
import { SeatChoiceContext } from "../table/seatChoice";
import { GameHeader } from "./GameHeader";
import { GameRoot } from "./GameRoot";
import { FloatingWidget } from "./FloatingWidget";
import { ScoreboardGrid } from "./ScoreboardGrid";
import { Sheet } from "./Home/Sheet";
import { FatalErrorOverlay } from "./FatalErrorOverlay";
import { WinnerOverlay } from "./WinnerOverlay";
import { FloatingActionOverlay } from "./FloatingActionOverlay";
import { useAtomValue, useSetAtom } from "jotai";
import { sfx } from "../utils/audio";
import {
  actionsPanelHeightAtom,
  isMenuOpenAtom,
  isScoreboardOpenAtom,
} from "../state";
import { actionsNeedPanel } from "../table/barActions";
import { useTableIntents } from "../table/TableIntentsContext";
import { useTableChrome } from "../table/TableChromeContext";
import type { TableWidget } from "../table/widgetAttention";
import type { ViewPresenter } from "../presenter/viewPresenter";
import type { FloatingDecoration } from "../presenter/floating";
import type { StartGameKind } from "../presenter/startGameProgress";
import type { Presentation } from "../hooks/useViewPresenter";
import { usePositionedFloatingItems } from "../hooks/usePositionedFloatingItems";
import { t } from "../i18n";
import { gameWords, say } from "../i18n/gameText";

/** Enough height over a pile for a two-line count step and the screen's margin. */
const ROOM_FOR_STEP_PX = 90;

function resolveAnnouncementPosition(item: FloatingDecoration) {
  if (item.kind === "announcement" && item.anchor?.type === "pile") {
    const target = document.querySelector(
      `[data-testid="pile:${item.anchor.pileId}"]`
    );
    if (target instanceof HTMLElement) {
      const rect = target.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      if (!item.steady) return { x, y: rect.top + rect.height / 2 };
      // A step of a count stays a while: by its cards, not over them; above
      // them, unless they sit at the top of the screen.
      return rect.top >= ROOM_FOR_STEP_PX
        ? { x, y: rect.top, side: "above" as const }
        : { x, y: rect.bottom, side: "below" as const };
    }
  }
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

type GameShellProps = {
  view: GameView;
  layout: GameLayout | null;
  playerId: string;
  seats: SeatStatus[];
  isConnected: boolean;
  onStartGame: (kind: StartGameKind) => void;
  presenter: ViewPresenter;
  presentation: Presentation;
  isAnyEndOverlayVisible: boolean;
  onRulesClick: () => void;
  onScoresClick: () => void;
  onCloseMenuScores?: () => void;
  /** Which header widgets also sit on the table. */
  docked: Record<TableWidget, boolean>;
  onExitToSelection: () => void;
  winnerLabel?: string;
  /** Restarts, with a new seed when given, and deals the first hand. */
  onRestart: (seed?: string) => void;
  onSettingsClick: () => void;
  onEndOverlayMinimizedChange: (isMinimized: boolean) => void;
  identityLabel: string;
  /** Gives the table's open seats to bots. */
  onFillWithBots: () => void;
  /** Lets a bot play an away player's seat until they come back. */
  onLetBotPlay: (seatId: string) => void;
  onTakeBack: () => void;
  /** Moves the viewer to another open seat before the deal. */
  onSitAt: (seatId: string) => void;
};

export function GameShell({
  view,
  layout,
  playerId,
  seats,
  isConnected,
  onStartGame,
  presenter,
  presentation,
  isAnyEndOverlayVisible,
  onRulesClick,
  onScoresClick,
  onCloseMenuScores,
  docked,
  onExitToSelection,
  winnerLabel,
  onRestart,
  onSettingsClick,
  onEndOverlayMinimizedChange,
  identityLabel,
  onFillWithBots,
  onLetBotPlay,
  onTakeBack,
  onSitAt,
}: GameShellProps) {
  const { gameId } = view;
  const tableIntents = useTableIntents();
  const chrome = useTableChrome();
  const isMenuOpen = useAtomValue(isMenuOpenAtom);
  const isScoreboardOpen = useAtomValue(isScoreboardOpenAtom);
  const soleScoreboardTitle =
    view.scoreboards.length === 1 ? view.scoreboards[0].title : undefined;
  const mySeat = view.seats?.find((s: SeatView) => s.seatId === playerId);
  const actionsDisabled = !mySeat || mySeat.bot;
  const { floating } = presentation;
  const announcements = useMemo(
    () => floating.filter((item) => item.kind === "announcement"),
    [floating]
  );
  // The box waits for a passing announcement to fade rather than open under it.
  const isActionsOpen =
    !docked.actions &&
    !actionsDisabled &&
    actionsNeedPanel(view) &&
    !announcements.some((item) => !item.steady);
  const actionSlotRef = useRef<HTMLDivElement | null>(null);
  const setActionsPanelHeight = useSetAtom(actionsPanelHeightAtom);
  useLayoutEffect(() => {
    const slot = actionSlotRef.current;
    if (!isActionsOpen || !slot) {
      setActionsPanelHeight(0);
      return;
    }
    // Layout height: the panel's opening zoom does not change the room it takes.
    const observer = new ResizeObserver(() =>
      setActionsPanelHeight(slot.offsetHeight)
    );
    observer.observe(slot);
    return () => {
      observer.disconnect();
      setActionsPanelHeight(0);
    };
  }, [isActionsOpen, setActionsPanelHeight]);
  const actionBubbles = useMemo(
    () => floating.filter((item) => item.kind === "action"),
    [floating]
  );
  const announcementItems = usePositionedFloatingItems(
    announcements,
    resolveAnnouncementPosition
  );
  const completeFloating = useCallback(
    (id: string) => presenter.completeFloating(id),
    [presenter]
  );

  const waitingFor = playersWaitedFor(view);
  return (
    <SeatChoiceContext.Provider value={waitingFor > 0 ? onSitAt : null}>
      <div
        className="game-layout flex flex-col h-full w-full overflow-hidden"
        data-testid="game-table"
        data-actions-open={isActionsOpen}
        data-table-settled={presentation.settled ? "true" : "false"}
        data-connected={isConnected ? "true" : "false"}
      >
        <GameHeader
          className={isAnyEndOverlayVisible ? "z-[1100]" : "z-50"}
          isOverlayActive={isAnyEndOverlayVisible}
          transitionCards={presentation.headerTransitionCards}
          onMenuClick={() => chrome.toggle("menu")}
          isMenuOpen={isMenuOpen}
        />
        <div className="flex-1 relative isolate overflow-hidden">
          <GameRoot
            view={view}
            dealView={presentation.dealView}
            settled={presentation.settled}
            layout={layout}
            playerId={playerId}
            disabled={!isConnected}
            highlightedWidget={presentation.highlightedWidget}
            actionBubbles={actionBubbles}
            onFloatingComplete={completeFloating}
          />
          {!isConnected && (
            // Greys the cards and takes their taps while the connection is
            // away; the menu stays usable over it.
            <div className="table-offline-veil" aria-hidden="true" />
          )}
          <FloatingActionOverlay
            actions={announcementItems}
            onComplete={completeFloating}
            durationMs={2800}
            viewTransitionName="announcement-overlay"
          />
          <FatalErrorOverlay
            gameId={gameId}
            onExitToSelection={onExitToSelection}
            onTakeBack={onTakeBack}
          />
          <WinnerOverlay
            outcome={outcomeOf(view)}
            winner={view.winner}
            winnerLabel={winnerLabel}
            seats={seats}
            viewerSeatId={playerId}
            onRestart={() => onRestart()}
            onExit={onExitToSelection}
            onMinimizedChange={onEndOverlayMinimizedChange}
          />
          <GameHUD
            gameId={gameId}
            layout={layout}
            onScoresClick={onScoresClick}
            onRulesClick={onRulesClick}
            onExit={onExitToSelection}
            onReset={() => onRestart()}
            onResetWithSeed={onRestart}
            onSettingsClick={onSettingsClick}
            onLetBotPlay={onLetBotPlay}
            identityLabel={identityLabel}
          />
          {(onCloseMenuScores || isScoreboardOpen) &&
            view.scoreboards.length > 0 && (
              <Sheet
                // A game's only scoreboard names the sheet, rather than saying
                // "Scores" over its own title.
                title={
                  (typeof soleScoreboardTitle === "string"
                    ? gameWords(null, soleScoreboardTitle)
                    : say(soleScoreboardTitle)) || t("Scores")
                }
                centered
                onClose={
                  onCloseMenuScores ??
                  (() => chrome.apply([{ kind: "close-scoreboard" }]))
                }
                className="scores-sheet"
                testId="scores-sheet"
              >
                {view.scoreboards.map((scoreboard) => (
                  <ScoreboardGrid
                    key={scoreboard.id}
                    scoreboard={scoreboard}
                    hideTitle={!!soleScoreboardTitle}
                  />
                ))}
              </Sheet>
            )}
          <div
            className={`header-floating-panel fixed top-16 right-2 sm:right-4 pointer-events-none flex flex-col items-end ${
              isAnyEndOverlayVisible ? "z-[1110]" : "z-[70]"
            }`}
          >
            <div
              ref={actionSlotRef}
              className="header-panel-slot action-panel-slot"
              data-open={isActionsOpen}
            >
              <FloatingWidget
                config={{ widget: "actions", position: "top-right" }}
                view={view}
                onActionClick={(action) => {
                  if (
                    tableIntents.pressAction({ view, seatId: playerId }, action)
                  ) {
                    sfx.play("action");
                  }
                }}
                actionsDisabled={actionsDisabled}
                isOpen={isActionsOpen}
                showTrigger={false}
                className="relative flex flex-col items-end"
                panelClassName="header-protrude w-72 sm:w-80 max-h-[70vh] overflow-y-auto rounded-xl shadow-floating bg-surface-1/95 backdrop-blur-md border border-surface-3 animate-in fade-in zoom-in-95 duration-200"
              />
            </div>
          </div>
        </div>
        <TurnBar
          view={view}
          latestView={presentation.latestView}
          viewerSeatId={playerId}
          layout={layout}
          deal={presentation.startOverlay}
          onSkipDeal={presenter.requestSkip}
          count={presentation.count}
          onCount={{
            back: presenter.countBack,
            toggle: presenter.countToggle,
            next: presenter.countNext,
            done: presenter.countDone,
          }}
          onScores={
            view.scoreboards.length > 0
              ? () => chrome.apply([{ kind: "open-scoreboard" }])
              : undefined
          }
          onNextRound={() => {
            tableIntents.startDeal({ view, seatId: playerId }, "next");
            onStartGame("next");
            chrome.closeAll({ delayMs: 500 });
          }}
          waiting={{ players: waitingFor, onFill: onFillWithBots }}
          offline={!isConnected}
          actionsDisabled={actionsDisabled}
          attention={presentation.highlightedWidget === "actions"}
          onAction={(actionId) => {
            if (
              tableIntents.pressAction({ view, seatId: playerId }, actionId)
            ) {
              sfx.play("action");
            }
          }}
        />
      </div>
    </SeatChoiceContext.Provider>
  );
}
