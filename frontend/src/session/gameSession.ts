import type {
  GameErrorCode,
  GameErrorPayload,
  GameStartSuccessPayload,
  GameStatusPayload,
  GameView,
  SeatStatus,
  SeatStatusEvent,
} from "../../../shared/schemas";
import type { Text } from "../../../shared/phrase";
import type {
  ServerConnection,
  ServerEvent,
} from "../connection/serverConnection";
import type { ServerConnectionState } from "../state";
import { progressOf } from "./myGames";

/** How often "last played" moves on while nothing else changes. */
const PROGRESS_REFRESH_MS = 60_000;
import { parseRoute, type ParsedRoute } from "../utils/appRouting";
import { routeGameEvents } from "./gameEvents";
import { tablePreviewOf, type TablePreviewData } from "../table/tablePreview";

/** A game this browser joined, so entering it again retakes the same seat. */
export type RecentGameEntry = {
  gameId: string;
  rulesId: string;
  lastPlayerId: string;
  lastJoinedAt: number;
  /** Whose turn it was and whether the game had ended, when last seen. */
  progress?: { turn: "you" | "them"; finished: boolean; at: number };
  /** The table as last seen, for Home's picture of the game. */
  preview?: TablePreviewData;
};

export type RouteError =
  | null
  | { kind: "GAME_NOT_FOUND"; gameId?: string; rulesId?: string }
  /** Online tables are for signed-in members of the family. */
  | { kind: "FAMILY_REQUIRED"; gameId?: string; rulesId?: string }
  /** The game is kept on the device, but its save can't be opened. */
  | {
      kind: "SAVE_UNREADABLE";
      gameId?: string;
      rulesId?: string;
      message: Text;
    };

/** The last join request, replayed to get the same seat back after a reconnect. */
type LastJoin = {
  gameId: string;
  rulesId: string;
  playerId: string;
};

export type GameErrorReaction =
  /** The game is gone: forget it and go back to the lobby. */
  | "leave-missing-game"
  /** The game can't be opened as things are: say why, and keep it. */
  | "leave-closed-game"
  /** The server lost this connection's seat: replay the last join. */
  | "rejoin"
  /** The seat can't be taken: stop auto-joining it. */
  | "forget-seat"
  | "notify";

export function reactionToGameError(code?: GameErrorCode): GameErrorReaction {
  switch (code) {
    case "game-not-found":
      return "leave-missing-game";
    case "family-required":
    case "save-unreadable":
      return "leave-closed-game";
    case "not-joined":
      return "rejoin";
    case "join-rejected":
      return "forget-seat";
    default:
      return "notify";
  }
}

type AutoJoinDecision =
  | { kind: "none" }
  | { kind: "rejoin-seat"; playerId: string }
  | { kind: "watch" };

/**
 * Entering a game: a seat this browser held last time is taken again;
 * otherwise the client watches the game until the player picks a seat.
 */
function decideAutoJoin(input: {
  gameId: string;
  routeError: RouteError;
  joinedGameId: string | null;
  recentEntry?: { lastPlayerId: string };
  hasView: boolean;
}): AutoJoinDecision {
  if (!input.gameId || input.routeError) return { kind: "none" };
  if (input.joinedGameId === input.gameId) return { kind: "none" };

  if (input.recentEntry) {
    return { kind: "rejoin-seat", playerId: input.recentEntry.lastPlayerId };
  }
  if (input.hasView) return { kind: "none" };
  return { kind: "watch" };
}

/** What the rest of the frontend may read about the game. */
export type GameSessionState = {
  gameId: string;
  rulesId: string | null;
  playerId: string | null;
  seats: SeatStatus[];
  gameSeed: string | null;
  routeError: RouteError;
  /** The rules id of a game being started, until the server answers. */
  startingRulesId: string | null;
  /** Whether the server can be reached; connecting until it first answers. */
  connection: ServerConnectionState;
  /** The game whose seats have arrived; null until they do. */
  seatsGameId: string | null;
};

/** The address bar. Paths are `/`, `/<rulesId>` or `/<rulesId>/<gameId>`. */
export type GameSessionHistory = {
  path(): string;
  push(path: string): void;
  replace(path: string): void;
  /** Calls back when the user moves through history. */
  listen(onNavigate: () => void): () => void;
};

export type GameSessionLobby = {
  /** Rules ids of the known games; empty until loaded. */
  availableRulesIds(): string[];
  activeGames(): { gameId: string; rulesId: string }[];
  /** Reloads the lobby's list of active games. */
  refreshActiveGames(): Promise<void>;
  gameExists(gameId: string): Promise<boolean>;
};

export type RecentGames = {
  get(): RecentGameEntry[];
  set(entries: RecentGameEntry[]): void;
};

/** The table the client shows for the game. */
export type GameSessionView = {
  current(): GameView | null;
  reset(): void;
};

export type GameSessionDeps = {
  connection: ServerConnection;
  history: GameSessionHistory;
  lobby: GameSessionLobby;
  recentGames: RecentGames;
  view: GameSessionView;
  initialPlayerId: string | null;
  render(state: GameSessionState): void;
};

export type GameSession = ReturnType<typeof createGameSession>;

const notFound = (route: NonNullable<ParsedRoute>): RouteError => ({
  kind: "GAME_NOT_FOUND",
  gameId: route.kind === "explicit" ? route.gameId : "",
  rulesId: route.rulesId,
});

/**
 * The game this client is in: entering it from the address bar or the lobby,
 * taking a seat or watching, getting the seat back after a reconnect, and
 * leaving, whether on purpose or because the game is gone. Every way out of a
 * game goes through `clearGame`.
 *
 * After every verb and server event the session re-checks auto-join: entering
 * a game takes back the seat this browser last held there, or else watches.
 */
export function createGameSession(deps: GameSessionDeps) {
  const { connection, history, lobby, recentGames, view } = deps;

  let state: GameSessionState = {
    gameId: "",
    rulesId: null,
    playerId: deps.initialPlayerId,
    seats: [],
    gameSeed: null,
    routeError: null,
    startingRulesId: null,
    connection: "connecting",
    seatsGameId: null,
  };
  let joinedGameId: string | null = null;
  /** The seat a table being opened for the family seats this player in. */
  let lastJoin: LastJoin | null = null;
  let isRoutePending = true;
  /** The player gave up waiting for a game being started. */
  let startAbandoned = false;
  let wasDisconnected = false;

  const commit = (patch: Partial<GameSessionState>) => {
    state = { ...state, ...patch };
    deps.render(state);
  };

  const replaceWithLobbyPath = (warning: string) => {
    try {
      history.replace("/");
    } catch (err) {
      // Some Safari builds reject replaceState here; the 404 still shows.
      console.warn(warning, err);
    }
  };

  const refreshActiveGames = (context: string) => {
    lobby.refreshActiveGames().catch((err) => {
      console.error("Failed to fetch active games", context, err);
    });
  };

  const upsertRecentGame = (entry: RecentGameEntry) => {
    const previous = recentGames
      .get()
      .find((game) => game.gameId === entry.gameId);
    recentGames.set([
      {
        ...entry,
        ...(previous?.progress ? { progress: previous.progress } : {}),
        ...(previous?.preview ? { preview: previous.preview } : {}),
      },
      ...recentGames.get().filter((game) => game.gameId !== entry.gameId),
    ]);
  };

  /** Remembers whose turn it is in the viewer's game, for Home. */
  const noteProgress = (
    view: Pick<
      GameView,
      "gameId" | "currentPlayer" | "winner" | "piles" | "seats"
    >
  ) => {
    const entries = recentGames.get();
    const entry = entries.find((game) => game.gameId === view.gameId);
    if (!entry) return;
    const next = progressOf(view, entry.lastPlayerId);
    const preview = tablePreviewOf(view, entry.lastPlayerId);
    const now = Date.now();
    const seen = entry.progress;
    if (
      seen &&
      seen.turn === next.turn &&
      seen.finished === next.finished &&
      now - seen.at < PROGRESS_REFRESH_MS &&
      JSON.stringify(entry.preview) === JSON.stringify(preview)
    ) {
      return;
    }
    recentGames.set(
      entries.map((game) =>
        game === entry
          ? {
              ...game,
              progress: { ...next, at: now },
              preview,
            }
          : game
      )
    );
  };

  const removeRecentGame = (gameId: string) => {
    recentGames.set(recentGames.get().filter((game) => game.gameId !== gameId));
  };

  const leaveOnServer = () => {
    if (state.gameId) connection.send("game:leave");
  };

  const clearGame = (options: {
    forgetPlayer: boolean;
    routeError?: RouteError;
  }) => {
    view.reset();
    joinedGameId = null;
    lastJoin = null;
    commit({
      gameId: "",
      rulesId: null,
      seats: [],
      seatsGameId: null,
      gameSeed: null,
      routeError: options.routeError ?? null,
      ...(options.forgetPlayer ? { playerId: null } : {}),
    });
  };

  /** Remembers a seat so the game session takes it again after a reconnect. */
  const rememberSeat = (gameId: string, rulesId: string, playerId: string) => {
    lastJoin = { gameId, rulesId, playerId };
    if (rulesId) {
      upsertRecentGame({
        gameId,
        rulesId,
        lastPlayerId: playerId,
        lastJoinedAt: Date.now(),
      });
    }
    joinedGameId = gameId;
  };

  const join = (gameId: string, rulesId: string, playerId: string) => {
    rememberSeat(gameId, rulesId, playerId);
    connection.send("game:join", { gameId, playerId });
  };

  const watchGame = (gameId: string) => {
    joinedGameId = gameId;
    connection.send("game:watch", { gameId });
  };

  const autoJoin = () => {
    const { gameId, playerId } = state;
    const rulesId = state.rulesId ?? "";
    const decision = decideAutoJoin({
      gameId,
      routeError: state.routeError,
      joinedGameId,
      recentEntry: recentGames.get().find((entry) => entry.gameId === gameId),
      hasView: view.current() !== null,
    });
    if (decision.kind === "rejoin-seat") {
      if (playerId !== decision.playerId) {
        commit({ playerId: decision.playerId });
      }
      join(gameId, rulesId, decision.playerId);
    } else if (decision.kind === "watch") {
      if (playerId !== null) commit({ playerId: null });
      watchGame(gameId);
    }
  };

  /** Runs a verb or event, then re-checks auto-join against the result. */
  const settling =
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      const result = fn(...args);
      autoJoin();
      return result;
    };

  /** A game's own address, `/<rulesId>`, goes Home: games start from there. */
  const enterDefaultRoute = () => {
    clearGame({ forgetPlayer: true });
    replaceWithLobbyPath("Failed to replaceState for a game's address");
  };

  /** Enters the route the page loaded with, once the known games are in. */
  const enterInitialRoute = () => {
    const route = parseRoute(history.path());
    if (!route) {
      isRoutePending = false;
      return;
    }
    const available = lobby.availableRulesIds();
    // Unknown rules ids can only be told apart once the games are loaded.
    if (available.length === 0) return;
    isRoutePending = false;

    if (!available.includes(route.rulesId)) {
      commit({ routeError: notFound(route) });
      replaceWithLobbyPath(
        "Failed to replaceState after invalid initial route"
      );
      return;
    }
    if (route.kind === "explicit") {
      commit({ rulesId: route.rulesId, gameId: route.gameId });
      return;
    }
    enterDefaultRoute();
  };

  const navigate = () => {
    const route = parseRoute(history.path());
    if (!route) {
      leaveOnServer();
      clearGame({ forgetPlayer: true });
      refreshActiveGames("after popstate");
      return;
    }

    const available = lobby.availableRulesIds();
    if (available.length > 0 && !available.includes(route.rulesId)) {
      leaveOnServer();
      clearGame({ forgetPlayer: true, routeError: notFound(route) });
      replaceWithLobbyPath("Failed to replaceState after invalid game route");
      return;
    }

    if (route.kind === "explicit") {
      // Layers over the table (its menu, Settings) are history entries on
      // the same path; going back through them stays in the game.
      if (
        route.gameId === state.gameId &&
        route.rulesId === state.rulesId &&
        !state.routeError
      ) {
        return;
      }
      joinedGameId = null;
      commit({
        routeError: null,
        rulesId: route.rulesId,
        gameId: route.gameId,
      });
      return;
    }
    joinedGameId = null;
    enterDefaultRoute();
  };

  /** The game the client is in, or the one its address names. */
  const currentGame = () => {
    const route = parseRoute(history.path());
    return {
      gameId: state.gameId || (route?.kind === "explicit" ? route.gameId : ""),
      rulesId: state.rulesId ?? route?.rulesId,
    };
  };

  /** The game no longer exists on the server: forget it and show the 404. */
  const leaveMissingGame = () => {
    if (state.routeError) return;
    const current = currentGame();
    if (current.gameId) removeRecentGame(current.gameId);
    clearGame({
      forgetPlayer: false,
      routeError: { kind: "GAME_NOT_FOUND", ...current },
    });
    replaceWithLobbyPath("Failed to replaceState after Game not found");
  };

  /**
   * The game exists but can't be opened now: the player isn't signed in to
   * the family, or the device can't read the game's save. Leave it and say
   * why; it stays among the player's games.
   */
  const leaveClosedGame = (error: GameErrorPayload) => {
    if (state.routeError) return;
    const current = currentGame();
    if (!current.gameId) return;
    leaveOnServer();
    clearGame({
      forgetPlayer: true,
      routeError:
        error.code === "save-unreadable"
          ? { kind: "SAVE_UNREADABLE", message: error.message, ...current }
          : { kind: "FAMILY_REQUIRED", ...current },
    });
    replaceWithLobbyPath("Failed to replaceState after a closed game");
  };

  /** The server refused this seat; stop rejoining it automatically. */
  const forgetSeat = () => {
    if (!state.gameId) return;
    removeRecentGame(state.gameId);
    joinedGameId = null;
    lastJoin = null;
    commit({ playerId: null });
  };

  const rejoin = () => {
    const { gameId } = state;
    if (!gameId) return;
    if (!lastJoin) {
      connection.send("game:watch", { gameId });
      return;
    }
    if (gameId !== lastJoin.gameId) return;
    join(lastJoin.gameId, lastJoin.rulesId, lastJoin.playerId);
  };

  const recoverAfterReconnect = () => {
    const { gameId } = state;
    if (!gameId) {
      rejoin();
      return;
    }
    lobby
      .gameExists(gameId)
      .then(
        settling((exists: boolean) => {
          if (exists) {
            rejoin();
            return;
          }
          console.warn(`Game ${gameId} not found on server after reconnection`);
          leaveMissingGame();
        })
      )
      .catch(
        settling((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          const isTransientNetworkError =
            /Failed to fetch|ERR_INTERNET_DISCONNECTED|NetworkError|Load failed/i.test(
              message
            );
          if (isTransientNetworkError) {
            console.warn(
              "Transient network error while verifying game existence after reconnection."
            );
          } else {
            console.error("Failed to verify game existence:", err);
          }
          // The join itself reports a missing game.
          rejoin();
        })
      );
  };

  const setConnected = (connected: boolean) => {
    if (!connected) {
      wasDisconnected = true;
      if (state.connection !== "offline") commit({ connection: "offline" });
      return;
    }
    if (state.connection !== "online") commit({ connection: "online" });
    if (!wasDisconnected) return;
    wasDisconnected = false;
    recoverAfterReconnect();
  };

  const attach = () => {
    const stopEvents = routeGameEvents(connection, {
      onState: settling((game: GameView) => {
        commit({ startingRulesId: null, rulesId: game.rulesId });
      }),
      onStatus: settling((status: GameStatusPayload) => {
        // A refusal to start a game (the server is full, too many at once)
        // comes as a warning; any warning or error ends the wait.
        if (
          status.tone === "error" ||
          (status.tone === "warning" && state.startingRulesId)
        ) {
          commit({ startingRulesId: null });
        }
      }),
      onGameError: settling((error: GameErrorPayload) => {
        commit({ startingRulesId: null });
        switch (reactionToGameError(error.code)) {
          case "leave-missing-game":
            leaveMissingGame();
            return;
          case "leave-closed-game":
            leaveClosedGame(error);
            return;
          case "rejoin":
            rejoin();
            return;
          case "forget-seat":
            forgetSeat();
            return;
          case "notify":
            return;
        }
      }),
      onSeats: settling((payload: SeatStatusEvent) => {
        const { gameId } = state;
        const shouldAdoptGameId =
          gameId === "" &&
          payload.gameId !== "" &&
          history.path() !== "/" &&
          !state.routeError;
        if (payload.gameId !== gameId && !shouldAdoptGameId) return;
        commit({
          seats: payload.seats,
          gameSeed: payload.seed ?? null,
          seatsGameId: payload.gameId,
          ...(shouldAdoptGameId ? { gameId: payload.gameId } : {}),
        });
      }),
      onGameStartSuccess: settling((game: GameStartSuccessPayload) => {
        if (startAbandoned) {
          startAbandoned = false;
          return;
        }
        commit({
          startingRulesId: null,
          gameId: game.gameId,
          rulesId: game.rulesId,
        });
        // The server seated this player when it opened the table.
        if (game.seatId) {
          rememberSeat(game.gameId, game.rulesId, game.seatId);
          commit({ playerId: game.seatId });
        }
        const path = `/${game.rulesId}/${game.gameId}`;
        if (history.path() !== path) history.push(path);
      }),
    });
    const connectionChanged = settling(setConnected);
    const stopConnection = connection.subscribe((event: ServerEvent) => {
      if (event.name === "connect") connectionChanged(true);
      if (event.name === "disconnect") connectionChanged(false);
    });
    const stopHistory = history.listen(settling(navigate));
    return () => {
      stopEvents();
      stopConnection();
      stopHistory();
    };
  };

  return {
    getState: (): GameSessionState => state,
    /** Subscribes to the server and the address bar; returns the detach. */
    attach,
    /** Re-checks the pending route and auto-join after outside inputs change. */
    reconcile: settling(() => {
      if (isRoutePending) enterInitialRoute();
    }),
    noteProgress,
    /** Follows a link from outside the app to an in-app path. */
    followLink: settling((path: string) => {
      history.replace(path);
      navigate();
    }),
    /** Opens a game from the lobby; the rules id is looked up when omitted. */
    openGame: settling((gameId: string, rulesId?: string) => {
      const knownRulesId =
        rulesId ??
        lobby.activeGames().find((game) => game.gameId === gameId)?.rulesId;
      if (!knownRulesId) {
        commit({ gameId });
        return;
      }
      history.push(`/${knownRulesId}/${gameId}`);
      commit({ gameId, rulesId: knownRulesId });
    }),
    /**
     * Opens a table for the family with this player in `seatId`; the other
     * seats wait for the family, or for bots when someone fills them.
     */
    openFamilyTable: settling(
      (rulesId: string, seatId: string, seed?: string) => {
        if (state.startingRulesId) return;
        leaveOnServer();
        startAbandoned = false;
        commit({ startingRulesId: rulesId });
        connection.send("game:start", rulesId, seed, { seatId });
      }
    ),
    /** Sits down at an open table, in a free seat. */
    joinTable: settling((gameId: string, rulesId: string, seatId: string) => {
      if (state.gameId && state.gameId !== gameId) leaveOnServer();
      const path = `/${rulesId}/${gameId}`;
      if (history.path() !== path) history.push(path);
      commit({ gameId, rulesId, playerId: seatId, routeError: null });
      join(gameId, rulesId, seatId);
    }),
    /** Gives every open seat at this player's table to a bot. */
    fillWithBots: () => {
      if (state.gameId) {
        connection.send("game:fill-with-bots", { gameId: state.gameId });
      }
    },
    /** Takes back the last move a person made, to get a stuck table going. */
    takeBack: () => {
      if (state.gameId) {
        connection.send("game:take-back", { gameId: state.gameId });
      }
    },
    /** Lets a bot play a seat whose player is away until they come back. */
    letBotPlay: (seatId: string) => {
      if (state.gameId) {
        connection.send("game:set-seat-ai", {
          gameId: state.gameId,
          seatId,
          bot: true,
        });
      }
    },
    /**
     * Starts a game with bots in every seat but the first, which this player
     * takes; it deals when its table shows.
     */
    playAgainstBots: settling(
      (rulesId: string, seed?: string, onDevice?: boolean) => {
        if (state.startingRulesId) return;
        leaveOnServer();
        startAbandoned = false;
        commit({ startingRulesId: rulesId });
        connection.send("game:start", rulesId, seed, {
          bots: true,
          ...(onDevice ? { onDevice: true } : {}),
        });
      }
    ),
    /** Stops waiting for a game being started; a late answer is ignored. */
    cancelStart: () => {
      if (!state.startingRulesId) return;
      startAbandoned = true;
      commit({ startingRulesId: null });
    },
    /** Back to Home; the seat stays this player's, to continue later. */
    exit: settling(() => {
      const { gameId } = state;
      if (gameId) connection.send("game:leave");
      clearGame({ forgetPlayer: true });
      history.push("/");
      refreshActiveGames("after leaving game");
    }),
    dismissRouteError: settling((options?: { refreshLobby?: boolean }) => {
      commit({ routeError: null });
      if (options?.refreshLobby) refreshActiveGames("after Game Not Found");
    }),
    /** The browser's own online/offline signal, alongside the connection's. */
    networkChanged: settling((online: boolean) => {
      if (online) connection.connect();
      setConnected(online);
    }),
  };
}
