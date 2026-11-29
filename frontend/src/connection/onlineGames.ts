import type { ActiveGameSummary } from "../../../shared/schemas";
import { IS_OFFLINE } from "./connection";
import { isOnDevice } from "./gamePlace";
import {
  fetchActiveGames,
  fetchGameInfo,
  fetchServerConfig,
  type ServerConfig,
} from "./restClient";

// One list, so a store holding it sees no change when offline asks again.
const NO_GAMES: ActiveGameSummary[] = [];

/**
 * What the server says about games, whatever the app's connection: with no
 * server (offline) there are no online games and no server settings, and a
 * game on the device is never the server's to know about. Callers ask without
 * checking which case they are in.
 */
export const onlineGames = {
  /** The server's games that are still going. */
  active: async (): Promise<ActiveGameSummary[]> =>
    IS_OFFLINE ? NO_GAMES : fetchActiveGames(),
  config: async (): Promise<ServerConfig> =>
    IS_OFFLINE ? {} : fetchServerConfig(),
  /**
   * False only when the server says it doesn't have the game; the device's
   * table answers for its own games when they are opened.
   */
  exists: async (gameId: string): Promise<boolean> =>
    IS_OFFLINE || isOnDevice(gameId) || (await fetchGameInfo(gameId)) !== null,
};
