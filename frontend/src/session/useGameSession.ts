import { useEffect, useState } from "react";
import { useAtomValue, useStore } from "jotai";
import {
  activeGamesAtom,
  availableGamesAtom,
  gameIdAtom,
  connectionAtom,
  playerIdAtom,
  gameResultsAtom,
  recentGamesAtom,
  gameSeedAtom,
  rulesIdAtom,
  seatStatusAtom,
} from "../state";
import { serverConnection } from "../connection/connection";
import { onlineGames } from "../connection/onlineGames";
import type { ViewPresenter } from "../presenter/viewPresenter";
import {
  createGameSession,
  type GameSessionHistory,
  type GameSession,
  type GameSessionState,
} from "./gameSession";
import { usePresentedView } from "../presenter/presented";
import { recordResult } from "./gameResults";

const browserHistory: GameSessionHistory = {
  path: () => window.location.pathname,
  push: (path) => window.history.pushState({}, "", path),
  replace: (path) => window.history.replaceState({}, "", path),
  listen: (onNavigate) => {
    window.addEventListener("popstate", onNavigate);
    return () => window.removeEventListener("popstate", onNavigate);
  },
};

/**
 * Binds the game session to the browser and mirrors the game into the atoms
 * components read. Callers act through the returned verbs.
 */
export function useGameSession(presenter: ViewPresenter): {
  session: GameSession;
  sessionState: GameSessionState;
} {
  const store = useStore();
  const [sessionState, setSessionState] = useState<GameSessionState | null>(
    null
  );
  const [session] = useState(() => {
    let written: GameSessionState | null = null;
    return createGameSession({
      connection: serverConnection,
      history: browserHistory,
      lobby: {
        availableRulesIds: () =>
          store.get(availableGamesAtom).map((game) => game.id),
        activeGames: () => store.get(activeGamesAtom),
        refreshActiveGames: async () => {
          store.set(activeGamesAtom, await onlineGames.active());
        },
        gameExists: onlineGames.exists,
      },
      recentGames: {
        get: () => store.get(recentGamesAtom),
        set: (entries) => store.set(recentGamesAtom, entries),
      },
      view: {
        current: () => presenter.getFrame().view,
        reset: () => presenter.reset(),
      },
      initialPlayerId: store.get(playerIdAtom),
      render: (state) => {
        const prev = written;
        written = state;
        if (prev?.gameId !== state.gameId) store.set(gameIdAtom, state.gameId);
        if (prev?.rulesId !== state.rulesId) {
          store.set(rulesIdAtom, state.rulesId);
        }
        if (prev?.playerId !== state.playerId) {
          store.set(playerIdAtom, state.playerId);
        }
        if (prev?.seats !== state.seats) store.set(seatStatusAtom, state.seats);
        if (prev?.gameSeed !== state.gameSeed) {
          store.set(gameSeedAtom, state.gameSeed);
        }
        if (prev?.connection !== state.connection) {
          store.set(connectionAtom, state.connection);
        }
        setSessionState(state);
      },
    });
  });

  useEffect(() => session.attach(), [session]);

  const view = usePresentedView();
  const recentGames = useAtomValue(recentGamesAtom);
  const availableGames = useAtomValue(availableGamesAtom);
  useEffect(() => {
    session.reconcile();
  }, [session, view, recentGames, availableGames]);

  useEffect(() => {
    if (view) session.noteProgress(view);
  }, [session, view]);

  useEffect(() => {
    if (!view) return;
    const entry = recentGames.find((game) => game.gameId === view.gameId);
    if (!entry) return;
    const results = store.get(gameResultsAtom);
    const next = recordResult(results, entry, view, Date.now());
    if (next !== results) store.set(gameResultsAtom, next);
  }, [store, view, recentGames]);

  useEffect(() => {
    const handleOnline = () => session.networkChanged(true);
    const handleOffline = () => session.networkChanged(false);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") serverConnection.connect();
    };
    if (!navigator.onLine) session.networkChanged(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [session]);

  return { session, sessionState: sessionState ?? session.getState() };
}
