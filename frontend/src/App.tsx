import { isOver } from "../../shared/outcome";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { platform } from "./platform";
import { SystemMessage } from "./components/SystemMessage";
import { LoadingScreen } from "./components/LoadingScreen";
import { CopyRow } from "./components/Home/menuControls";
import {
  activeGamesAtom,
  availableGamesAtom,
  gameIdAtom,
  playerIdAtom,
  seatStatusAtom,
  statusMessageAtom,
  connectionAtom,
  rulesIdAtom,
  gameLogVisibleAtom,
  isMenuOpenAtom,
  isScoreboardOpenAtom,
  backendRuntimeAtom,
  gameResultsAtom,
  recentGamesAtom,
  welcomedAtom,
  soundEnabledAtom,
  musicEnabledAtom,
  musicVolumeAtom,
  isEvaluatingMoveAtom,
  type StatusMessage,
} from "./state";
import { sfx } from "./utils/audio";
import { useGameMeta } from "./hooks/useGameMeta";
import { IS_OFFLINE, serverConnection } from "./connection/connection";
import { createTableIntents } from "./table/tableIntents";
import { linkedTable } from "./session/tableEntry";
import { useTableEntry } from "./session/useTableEntry";
import { TableIntentsContext } from "./table/TableIntentsContext";
import { AboutOverlay } from "./components/AboutOverlay";
import { useGameLog } from "./session/useGameLog";
import { chooseGameScreen } from "./session/gameScreen";
import { useTableLayout } from "./table/useTableLayout";
import { useWidgetAttention } from "./table/useWidgetAttention";
import { safeStartViewTransition } from "./utils/viewTransition";
import { HomeScreen } from "./components/Home/HomeScreen";
import { getGameDefinition } from "./connection/gameDefinitions";
import { firstFreeSeat } from "./session/freeSeat";
import { MyGamesSheet } from "./components/Home/MyGamesSheet";
import { StatsSheet } from "./components/Home/StatsSheet";
import { Welcome } from "./components/Home/Welcome";
import { listMyGames } from "./session/myGames";
import { deleteDeviceGames } from "./worker/saveStore";
import { isOnDevice } from "./connection/gamePlace";
import { GameSheet } from "./components/Home/GameSheet";
import { RulesSheet } from "./components/Home/RulesSheet";
import { SignInSheet } from "./components/Home/SignInSheet";
import { useMenuRoute } from "./components/Home/useMenuRoute";
import { useTableMenuHistory } from "./components/Home/useTableMenuHistory";
import { SettingsSheet } from "./components/Home/SettingsSheet";
import { AccountContext } from "./session/AccountContext";
import { useAccountValue } from "./session/useAccountValue";
import { useFamilyStatus } from "./session/useFamilyStatus";
import { GameShell } from "./components/GameShell";
import { createTableChrome } from "./table/tableChrome";
import { TableChromeContext } from "./table/TableChromeContext";
import { useGameTitle } from "./hooks/useGameTitle";
import { useGameSocketHandlers } from "./hooks/useGameSocketHandlers";
import { useViewPresenter } from "./hooks/useViewPresenter";
import { useToast } from "./hooks/useToast";
import { useLobbyData } from "./hooks/useLobbyData";
import { useShownConnection } from "./hooks/useShownConnection";
import { useGameSession } from "./session/useGameSession";
import { useIdentitySession } from "./session/useIdentitySession";
import { followIncomingUrl } from "./session/incomingLinks";
import { useScreenOrientation } from "./hooks/useScreenOrientation";
import { useLanguage } from "./hooks/useLanguage";
import { t } from "./i18n";
import { gameWords, say, setActiveGame } from "./i18n/gameText";
import type { RouteError } from "./session/gameSession";
import { useCardChoice } from "./table/moveGesture";
import { usePresentedView } from "./presenter/presented";
import { TableLinkContext } from "./presenter/tableLink";

export default function App() {
  const language = useLanguage();
  const view = usePresentedView();
  const playerId = useAtomValue(playerIdAtom);
  const gameId = useAtomValue(gameIdAtom);
  const seats = useAtomValue(seatStatusAtom);
  const connection = useAtomValue(connectionAtom);
  // A game on the device never waits for the server.
  const atOnlineTable = gameId !== "" && !isOnDevice(gameId);
  // A short drop shows nothing; the connection holds the moves sent meanwhile.
  const tableConnection = useShownConnection(atOnlineTable ? connection : null);
  const isConnected = tableConnection !== "offline";
  const [availableGames, setAvailableGames] = useAtom(availableGamesAtom);
  const [activeGames, setActiveGames] = useAtom(activeGamesAtom);
  const [recentGames, setRecentGames] = useAtom(recentGamesAtom);
  const gameResults = useAtomValue(gameResultsAtom);
  const nameOfGame = (id: string) =>
    gameWords(id, availableGames.find((game) => game.id === id)?.name ?? id);
  const setBackendRuntime = useSetAtom(backendRuntimeAtom);

  const rulesId = useAtomValue(rulesIdAtom);

  useScreenOrientation();
  const sounds = useAtomValue(soundEnabledAtom);
  const music = useAtomValue(musicEnabledAtom);
  const musicVolume = useAtomValue(musicVolumeAtom);
  useEffect(() => sfx.listen(), []);
  useEffect(() => sfx.setEnabled(sounds), [sounds]);
  useEffect(() => sfx.setMusic(music ? musicVolume : 0), [music, musicVolume]);
  const [isEndOverlayMinimized, setIsEndOverlayMinimized] = useState(false);

  const activeRulesId = view?.rulesId ?? rulesId;
  setActiveGame(activeRulesId || null, view?.seats);
  const table = useTableLayout(activeRulesId ?? "", view, playerId);

  const [isMenuOpen, setIsMenuOpen] = useAtom(isMenuOpenAtom);
  const gameLog = useGameLog();
  const isLogVisible = useAtomValue(gameLogVisibleAtom);

  const gameTitle = useGameTitle(activeRulesId);

  // A winner shows the end overlay, with the scores.
  const isWinnerOverlayVisible = !!view && isOver(view);

  // Pure UI overlays disable View Transitions entirely. Start/dealing and
  // winner overlays are excluded so dealing still animates while those
  // dialogs stay interactive.
  const menu = useMenuRoute();
  const isAboutVisible = menu.route.layers.includes("about");
  const isAnyModalOverlayOpen = isMenuOpen || isAboutVisible || isLogVisible;
  const { presenter, presentation, tableLink } = useViewPresenter({
    gameId,
    layout: table.layout,
    playerId,
    isModalOverlayOpen: isAnyModalOverlayOpen,
  });
  useEffect(() => {
    if (!gameId) gameLog.clear();
  }, [gameId, gameLog]);

  // The scores open by themselves only when the game is won, after any
  // count of them; between rounds the bar offers them instead.
  const isAnyEndOverlayVisible = isWinnerOverlayVisible && !presentation.count;

  useEffect(() => {
    if (!isAnyEndOverlayVisible) {
      setIsEndOverlayMinimized(false);
    }
  }, [isAnyEndOverlayVisible]);

  const store = useStore();
  const chrome = useMemo(() => {
    const atomOf = {
      menu: isMenuOpenAtom,
      scoreboard: isScoreboardOpenAtom,
      log: gameLogVisibleAtom,
    } as const;
    return createTableChrome({
      clock: {
        setTimeout: (callback, ms) => window.setTimeout(callback, ms),
        clearTimeout: (handle) => window.clearTimeout(handle),
      },
      panels: {
        isOpen: (panel) => store.get(atomOf[panel]),
        set: (panel, open) => store.set(atomOf[panel], open),
      },
      highlight: (widget) => presenter.highlightWidget(widget),
      batch: (update) => safeStartViewTransition(update),
    });
  }, [presenter, store]);
  const closeAll = useCallback(
    (delayMs?: number) => chrome.closeAll({ delayMs }),
    [chrome]
  );

  useWidgetAttention({
    gameId,
    view,
    table,
    isEndOverlayVisible: isAnyEndOverlayVisible,
    isEndOverlayMinimized,
    chrome,
  });

  // Update document title based on current game state
  useEffect(() => {
    if (gameTitle && gameId) {
      document.title = `AnyCard - ${gameTitle}`;
    } else {
      document.title = "AnyCard";
    }
  }, [gameTitle, gameId]);

  // The menu and its layers reflow in place on rotation and keyboard resize.
  useEffect(() => {
    if (isMenuOpen) return;
    let lastW = window.innerWidth;
    let lastH = window.innerHeight;
    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w !== lastW || h !== lastH) {
        lastW = w;
        lastH = h;
        closeAll();
      }
    };
    window.addEventListener("resize", handleResize);
    window.addEventListener("orientationchange", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("orientationchange", handleResize);
    };
  }, [closeAll, isMenuOpen]);

  const sortedAvailableGames = [...availableGames].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  );

  const { session, sessionState } = useGameSession(presenter);

  // Deep links (Android) enter like any route.
  useEffect(() => {
    const ports = {
      currentPath: () =>
        `${window.location.pathname}${window.location.search}${window.location.hash}`,
      follow: (path: string) => session.followLink(path),
    };
    return platform.onOpenedByLink((url) => followIncomingUrl(url, ports));
  }, [session]);
  const {
    routeError,
    startingRulesId: startingGameType,
    seatsGameId,
  } = sessionState;
  const { session: identitySession, state: identity } = useIdentitySession();

  const gameMeta = useGameMeta(view?.rulesId);

  const isLobbyView = !gameId && !routeError;
  const {
    isLobbyLoading,
    identityWarning,
    serverIdentityEnabled,
    refreshLobby,
  } = useLobbyData({
    setAvailableGames,
    setActiveGames,
    setBackendRuntime,
    isLobbyView,
  });

  const activeToasts = useAtomValue(statusMessageAtom);
  const { showToast, removeToast } = useToast();
  const setIsEvaluatingMove = useSetAtom(isEvaluatingMoveAtom);
  const tableIntents = useMemo(
    () =>
      createTableIntents({
        connection: serverConnection,
        presenter,
        setEvaluating: setIsEvaluatingMove,
        refuse: (message) => showToast(message, "error", "app"),
      }),
    [presenter, setIsEvaluatingMove, showToast]
  );
  const previousUiGameIdRef = useRef(gameId);

  useEffect(() => {
    if (previousUiGameIdRef.current !== gameId) {
      // Prevent transient overlay/highlight state from leaking between games.
      chrome.reset();
    }
    previousUiGameIdRef.current = gameId;
  }, [chrome, gameId]);

  const family = useFamilyStatus();
  // Entering or leaving a table moves the address without a history event.
  const syncMenu = menu.sync;
  useEffect(() => syncMenu(), [gameId, syncMenu]);
  const menuRoute = menu.route;
  useTableMenuHistory({
    menu,
    atTable: Boolean(gameId),
    isMenuOpen,
    setIsMenuOpen,
  });
  // Layers belong to the screen they were opened over: a table's menu at
  // a table, the menus before a table otherwise.
  const showMenuLayers = gameId
    ? menuRoute.screen === "table-menu"
    : !routeError && menuRoute.screen !== "table-menu";
  const myGames = listMyGames(recentGames, IS_OFFLINE ? null : activeGames);
  const [welcomed, setWelcomed] = useAtom(welcomedAtom);
  // The game a layer such as Rules is about: the one chosen on Home, or the
  // one at the table.
  const menuGameId =
    menuRoute.screen === "game"
      ? menuRoute.rulesId
      : gameId
        ? view?.rulesId
        : undefined;
  const menuGame =
    availableGames.find((game) => game.id === menuGameId) ?? null;

  const showStatus = useCallback(
    (message: Omit<StatusMessage, "id">) => {
      showToast(message.message, message.tone, message.source);
    },
    [showToast]
  );

  const account = useAccountValue({
    identity,
    identitySession,
    family,
    identityWarning,
    serverIdentityEnabled,
    showStatus,
  });

  useGameSocketHandlers(presenter, { showStatus });

  const handleReset = (seed?: string) => {
    if (!gameId || !view || !playerId) return;
    tableIntents.restartAndDeal(
      { view, seatId: playerId },
      { seed, stillInGame: () => session.getState().gameId === gameId }
    );
  };

  const handleExitToLobby = useCallback(() => {
    session.exit();
    chrome.reset();
  }, [chrome, session]);

  // Handle escape key to clear card selection in test mode
  const cardChoice = useCardChoice();
  const { chosen: chosenCard, clear: clearChosenCard } = cardChoice;
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && chosenCard) {
        sfx.play("tuck");
        clearChosenCard();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [chosenCard, clearChosenCard]);

  const isGameActive = Boolean(gameId && playerId && view);
  const gameScreen = chooseGameScreen({
    gameId,
    playerId,
    view,
    seatsGameId,
  });
  const linked = linkedTable({
    joinSheet: gameScreen.joinSheet,
    gameId,
    seatsGameId,
    rulesId,
    gameName: gameTitle,
    seats,
  });
  // Open tables for a family member, or anyone when sign-in is off.
  const openTables =
    !IS_OFFLINE && (!family.status.required || family.status.member)
      ? family.tables
      : null;
  // Play opens a family table only while the server can be reached.
  const withFamily = openTables !== null && connection === "online";

  // Arriving at a table: the first deal, Play's route, a link to a game.
  const { entry: tableEntry, waiting: pendingPlay } = useTableEntry(
    {
      playAgainstBots: session.playAgainstBots,
      openFamilyTable: session.openFamilyTable,
      joinTable: session.joinTable,
      cancelStart: session.cancelStart,
      firstSeatOf: async (id) => (await getGameDefinition(id))?.seats[0]?.id,
      startFirstDeal: (deal, seatId) =>
        tableIntents.startDeal({ view: deal, seatId }, "first"),
      tableFull: () => {
        showStatus({
          tone: "warning",
          source: "app",
          message: t("Every seat at that table is taken."),
        });
        handleExitToLobby();
      },
      openFailed: (error) =>
        showStatus({
          tone: "error",
          source: "app",
          message:
            error instanceof Error
              ? error.message
              : t("The game could not be opened"),
        }),
    },
    {
      isOffline: IS_OFFLINE,
      connection,
      familyKnown: family.known,
      openTables,
      gameId,
      view,
      seatId: playerId,
      tableDrawn: table.layout !== null,
      linked,
    }
  );
  const cancelOpening = tableEntry.cancel;
  const rootLayoutClass = isLobbyView
    ? "relative w-full h-[100dvh] md:h-full"
    : "relative h-[100dvh] overflow-hidden touch-none";
  const contentLayoutClass = gameId
    ? "absolute inset-0 w-full h-full px-0 py-0"
    : isLobbyView
      ? "w-full flex flex-col items-stretch justify-start h-full"
      : "w-full h-full flex flex-col items-center justify-center";

  // Logic: Show pattern in Lobby or Error screens (!gameId).
  // Hide in Game (gameId present).
  // Use bg-fixed to prevent the pattern from scrolling with the content.
  const bgClasses = "";

  return (
    <AccountContext.Provider value={account}>
      <TableIntentsContext.Provider value={tableIntents}>
        <TableChromeContext.Provider value={chrome}>
          <main
            className={`font-sans text-ink bg-surface-1 ${rootLayoutClass} ${bgClasses}`}
          >
            <div className={contentLayoutClass}>
              {!gameId && routeError && (
                <RouteErrorMessage
                  error={routeError}
                  gameName={nameOfGame}
                  onHome={() =>
                    session.dismissRouteError({ refreshLobby: true })
                  }
                  onSignIn={() => {
                    session.dismissRouteError();
                    menu.openLayer("sign-in");
                  }}
                />
              )}

              {/* MENUS */}
              {!gameId &&
                !routeError &&
                !welcomed &&
                myGames.length === 0 &&
                account.identityMode !== "user" &&
                menu.route.screen === "home" &&
                menu.route.layers.length === 0 &&
                window.location.pathname === "/" && (
                  <Welcome
                    withFamily={!IS_OFFLINE && account.isIdentityAvailable}
                    language={language.value}
                    onLanguage={language.set}
                    onFamily={() => {
                      setWelcomed(true);
                      menu.openLayer("sign-in");
                    }}
                    onPlay={() => setWelcomed(true)}
                  />
                )}

              {/* Home stays behind a message about a game that did not open. */}
              {!gameId && (
                <HomeScreen
                  isOffline={IS_OFFLINE}
                  connection={IS_OFFLINE ? null : connection}
                  isLoading={isLobbyLoading}
                  games={sortedAvailableGames}
                  myGames={myGames}
                  onContinue={(game) =>
                    session.openGame(game.gameId, game.rulesId)
                  }
                  onOpenMyGames={() =>
                    menu.open({ screen: "my-games", layers: [] })
                  }
                  onSelectGame={(game) =>
                    menu.open({ screen: "game", rulesId: game.id, layers: [] })
                  }
                  onRetry={refreshLobby}
                  onOpenSettings={() => menu.openLayer("settings")}
                  onOpenSignIn={() => menu.openLayer("sign-in")}
                  onOpenAbout={() => menu.openLayer("about")}
                  onOpenStats={() => menu.openLayer("stats")}
                  family={
                    family.status.member
                      ? {
                          people: family.people,
                          myUserId: identity.identity.userId,
                        }
                      : null
                  }
                  openTables={openTables}
                  onJoinTable={(table) => {
                    const seatId = firstFreeSeat(table);
                    if (seatId)
                      session.joinTable(table.gameId, table.rulesId, seatId);
                  }}
                />
              )}

              {!gameId && !routeError && menu.route.screen === "my-games" && (
                <MyGamesSheet
                  games={myGames}
                  nameOf={nameOfGame}
                  now={Date.now()}
                  onOpen={(game) => {
                    menu.clear();
                    session.openGame(game.gameId, game.rulesId);
                  }}
                  onRemove={(games) => {
                    const ids = new Set(games.map((game) => game.gameId));
                    setRecentGames((entries) =>
                      entries.filter((entry) => !ids.has(entry.gameId))
                    );
                    deleteDeviceGames(
                      games
                        .filter((game) => game.where === "device")
                        .map((game) => game.gameId)
                    );
                    if (games.length === myGames.length) menu.back();
                  }}
                  onClose={menu.back}
                />
              )}

              {!gameId && !routeError && menuGame && (
                <GameSheet
                  game={menuGame}
                  withFamily={withFamily}
                  offline={openTables !== null && connection === "offline"}
                  isStarting={Boolean(startingGameType || pendingPlay)}
                  onClose={menu.back}
                  onPlay={(seed) => {
                    menu.clear();
                    tableEntry.play(menuGame.id, seed);
                  }}
                  onHowToPlay={() => menu.openLayer("rules")}
                />
              )}
              {showMenuLayers &&
                menuRoute.layers.map((layer, index) => {
                  const key = `${index}:${layer}`;
                  switch (layer) {
                    case "rules":
                      return menuGame ? (
                        <RulesSheet
                          key={key}
                          rulesId={menuGame.id}
                          gameName={gameWords(menuGame.id, menuGame.name)}
                          onClose={menu.back}
                        />
                      ) : null;
                    case "sign-in":
                      return (
                        <SignInSheet
                          key={key}
                          done={
                            account.identityMode === "user" &&
                            !account.familyNeeded
                          }
                          onClose={menu.back}
                        />
                      );
                    case "settings":
                      return (
                        <SettingsSheet
                          key={key}
                          isOffline={IS_OFFLINE}
                          atTable={Boolean(gameId)}
                          onOpenSignIn={() => menu.openLayer("sign-in")}
                          onClose={menu.back}
                        />
                      );
                    case "about":
                      return <AboutOverlay key={key} onClose={menu.back} />;
                    case "stats":
                      return (
                        <StatsSheet
                          key={key}
                          results={gameResults}
                          nameOf={nameOfGame}
                          onClose={menu.back}
                        />
                      );
                  }
                })}

              {(startingGameType || pendingPlay) && !gameId && (
                <LoadingScreen
                  title={t("Opening the table…")}
                  onBack={cancelOpening}
                  onHistoryBack={cancelOpening}
                />
              )}

              {/* Show game board */}
              {isGameActive && view && playerId && (
                <TableLinkContext.Provider value={tableLink}>
                  <GameShell
                    view={view}
                    layout={table.layout}
                    playerId={playerId}
                    seats={seats}
                    isConnected={isConnected}
                    onStartGame={() =>
                      chrome.apply([{ kind: "close-scoreboard" }])
                    }
                    presenter={presenter}
                    presentation={presentation}
                    isAnyEndOverlayVisible={isAnyEndOverlayVisible}
                    onRulesClick={() => menu.openLayer("rules")}
                    onScoresClick={() => menu.openLayer("scores")}
                    onCloseMenuScores={
                      menuRoute.screen === "table-menu" &&
                      menuRoute.layers.at(-1) === "scores"
                        ? menu.back
                        : undefined
                    }
                    docked={table.docked}
                    onExitToSelection={handleExitToLobby}
                    winnerLabel={gameMeta?.winnerLabel}
                    onRestart={handleReset}
                    onSettingsClick={() => menu.openLayer("settings")}
                    onEndOverlayMinimizedChange={setIsEndOverlayMinimized}
                    identityLabel={account.identityLabel}
                    onFillWithBots={session.fillWithBots}
                    onLetBotPlay={session.letBotPlay}
                    onTakeBack={session.takeBack}
                    onSitAt={(seatId) =>
                      gameId &&
                      rulesId &&
                      session.joinTable(gameId, rulesId, seatId)
                    }
                  />
                </TableLinkContext.Provider>
              )}

              {(gameScreen.loading || gameScreen.returning) && (
                <LoadingScreen
                  title={
                    gameScreen.loading
                      ? t("Opening the table…")
                      : t("Returning to the table…")
                  }
                  onBack={handleExitToLobby}
                />
              )}
            </div>

            {/* Toast Notifications: only the newest message is shown */}
            <div
              className="toast-host pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+3.75rem)] z-[1100] w-[min(22rem,calc(100vw-1.5rem))] -translate-x-1/2 sm:bottom-4 sm:left-auto sm:right-4 sm:top-auto sm:translate-x-0"
              data-testid="status-message"
            >
              {activeToasts.slice(0, 1).map((toast) => {
                return (
                  <button
                    key={toast.id}
                    type="button"
                    onClick={() => removeToast(toast.id)}
                    data-testid={
                      toast.tone === "error"
                        ? "error-message"
                        : "status-message"
                    }
                    aria-live={toast.tone === "error" ? "assertive" : "polite"}
                    data-tone={toast.tone}
                    data-leaving={toast.leaving || undefined}
                    className="table-toast pointer-events-auto animate-toast-pop"
                  >
                    <span className="table-toast-dot" aria-hidden="true" />
                    <span className="table-toast-text">
                      {say(toast.message)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Hidden debug panel for test automation */}
            <div data-testid="meta:debug-panel" className="sr-only">
              <div data-testid="meta:current-player">
                {view?.currentPlayer || ""}
              </div>
              <div data-testid="meta:currentPlayer">
                {view?.currentPlayer || ""}
              </div>
              <div data-testid="meta:gameId">{view?.gameId || ""}</div>
              <div data-testid="meta:playerId">{playerId || ""}</div>
              <div data-testid="meta:game-id">{view?.gameId || ""}</div>
              <div data-testid="meta:player-id">{playerId || ""}</div>
              <div data-testid="meta:phase">{view?.metadata?.phase ?? ""}</div>
              <div data-testid="meta:winner">{view?.winner || ""}</div>
              <div data-testid="meta:winner-label">
                {gameMeta?.winnerLabel ?? ""}
              </div>
            </div>
          </main>
        </TableChromeContext.Provider>
      </TableIntentsContext.Provider>
    </AccountContext.Provider>
  );
}

/** Why a game the player tried to open did not open, and the way on. */
function RouteErrorMessage({
  error,
  gameName,
  onHome,
  onSignIn,
}: {
  error: NonNullable<RouteError>;
  gameName: (rulesId: string) => string;
  onHome: () => void;
  onSignIn: () => void;
}) {
  const details = (
    <>
      {error.rulesId && (
        <CopyRow label={t("Game")} value={gameName(error.rulesId)} />
      )}
      {error.gameId && <CopyRow label={t("Game ID")} value={error.gameId} />}
    </>
  );
  const home = { label: t("Back to Home"), onClick: onHome };
  switch (error.kind) {
    case "GAME_NOT_FOUND":
      return (
        <SystemMessage
          testId="game-not-found"
          title={t("Game not found")}
          text={t(
            "This game can't be opened. It may have finished, or it was cleared away."
          )}
          primary={home}
          details={details}
        />
      );
    case "FAMILY_REQUIRED":
      return (
        <SystemMessage
          testId="family-required"
          title={t("Sign in to open this table")}
          text={t(
            "To sit at an online table, sign in and enter the family code."
          )}
          primary={{ label: t("Sign in"), onClick: onSignIn }}
          secondary={home}
          onDismiss={onHome}
          details={details}
        />
      );
    case "SAVE_UNREADABLE":
      return (
        <SystemMessage
          testId="save-unreadable"
          title={t("This game can't be opened")}
          text={say(error.message)}
          primary={home}
          details={details}
        />
      );
  }
}
