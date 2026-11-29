import type { GameView } from "../../../shared/schemas";

/**
 * What the game screen shows and says about the game, decided from the game
 * session's state and the current view in one place, so the app shell and
 * the in-game menu agree.
 */

export type ListedGame = {
  gameId: string;
  persistence?: { persistedAt?: string | null } | null;
};

export type GameScreenSummary = {
  seed: string | null;
  savePersistedAt: string | null;
  saveHydratedAt: string | null;
};

const text = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/** The view's metadata first, then the lobby's listing of the game. */
export function summarizeGame(input: {
  gameId: string | null;
  view: GameView | null;
  activeGames: readonly ListedGame[];
  gameSeed: string | null;
}): GameScreenSummary {
  const metadata = input.view?.metadata;
  const listed =
    input.activeGames.find((game) => game.gameId === input.gameId) ?? null;
  return {
    seed: text(metadata?.seed) ?? input.gameSeed,
    savePersistedAt:
      text(metadata?.savePersistedAt) ??
      listed?.persistence?.persistedAt ??
      null,
    saveHydratedAt: text(metadata?.saveHydratedAt),
  };
}

export type GameScreen = {
  /** In the game without a seat: the free seats, to sit down at one. */
  joinSheet: boolean;
  /** The game was entered but neither its seats nor its view have arrived. */
  loading: boolean;
  /** Seated, while the table comes back. */
  returning: boolean;
};

export function chooseGameScreen(input: {
  gameId: string | null;
  playerId: string | null;
  view: GameView | null;
  /** The game whose seats have arrived, if any. */
  seatsGameId: string | null;
}): GameScreen {
  const { gameId, playerId, view } = input;
  if (!gameId) return { joinSheet: false, loading: false, returning: false };

  // A seated player is at the table, also while it waits for others.
  const isGameActive = Boolean(playerId && view);
  const joinSheet = playerId === null;
  const loaded = input.seatsGameId === gameId || view?.gameId === gameId;
  return {
    joinSheet,
    loading: (!view || !playerId) && !loaded,
    returning: !isGameActive && !joinSheet,
  };
}
