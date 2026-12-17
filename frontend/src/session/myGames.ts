import { isOver } from "../../../shared/outcome";
import type { ActiveGameSummary, GameView } from "../../../shared/schemas";
import type { RecentGameEntry } from "./gameSession";
import type { TablePreviewData } from "../table/tablePreview";
import { isOnDevice } from "../connection/gamePlace";

export type MyGameState =
  "your-turn" | "their-turn" | "waiting" | "finished" | "unavailable";

/** One of the viewer's games, as Home lists it. */
export type MyGame = {
  gameId: string;
  rulesId: string;
  where: "device" | "online";
  state: MyGameState;
  /** Empty seats, while the game waits for players. */
  waitingFor: number;
  lastPlayedAt: number;
  /** The table as last seen; absent for a game not yet seen at its table. */
  preview?: TablePreviewData;
};

/** What the viewer last saw of a game, kept with the remembered entry. */
export type GameProgress = NonNullable<RecentGameEntry["progress"]>;

export function progressOf(
  view: Pick<GameView, "currentPlayer" | "winner" | "outcome">,
  seatId: string
): Omit<GameProgress, "at"> {
  return {
    turn: view.currentPlayer === seatId ? "you" : "them",
    finished: isOver(view),
  };
}

function stateOf(
  entry: RecentGameEntry,
  online: ActiveGameSummary[] | null
): { state: MyGameState; waitingFor: number } {
  const progress = entry.progress;
  if (progress?.finished) return { state: "finished", waitingFor: 0 };
  if (isOnDevice(entry.gameId)) {
    return {
      state: progress?.turn === "them" ? "their-turn" : "your-turn",
      waitingFor: 0,
    };
  }
  const summary = online?.find((game) => game.gameId === entry.gameId);
  if (!summary) return { state: "unavailable", waitingFor: 0 };
  if (summary.hasWinner || summary.status === "finished") {
    return { state: "finished", waitingFor: 0 };
  }
  if (summary.status === "waiting") {
    return {
      state: "waiting",
      waitingFor: Math.max(0, summary.numSeats - summary.numOccupiedSeats),
    };
  }
  const yours =
    summary.currentPlayer != null
      ? summary.currentPlayer === entry.lastPlayerId
      : progress?.turn !== "them";
  return { state: yours ? "your-turn" : "their-turn", waitingFor: 0 };
}

/**
 * Every game this browser has played, newest first. `online` is the server's
 * list of games, or null when there is no server to ask (offline).
 */
export function listMyGames(
  recent: RecentGameEntry[],
  online: ActiveGameSummary[] | null
): MyGame[] {
  return recent
    .map((entry) => ({
      gameId: entry.gameId,
      rulesId: entry.rulesId,
      where: isOnDevice(entry.gameId)
        ? ("device" as const)
        : ("online" as const),
      ...stateOf(entry, online),
      lastPlayedAt: Math.max(entry.lastJoinedAt, entry.progress?.at ?? 0),
      ...(entry.preview ? { preview: entry.preview } : {}),
    }))
    .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
}

/** The games to pick up, newest first: neither finished nor out of reach. */
export function openGames(games: MyGame[]): MyGame[] {
  return games.filter(
    (game) => game.state !== "finished" && game.state !== "unavailable"
  );
}

/**
 * Whether the viewer may take a game off their list. A game on this device is
 * theirs alone. An online game is shared, so it goes only once no one can
 * play it, and then only from this list: the server keeps it for the others.
 */
export function canRemove(game: MyGame): boolean {
  return (
    game.where === "device" ||
    game.state === "finished" ||
    game.state === "unavailable"
  );
}
