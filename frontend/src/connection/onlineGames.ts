import type { ActiveGameSummary } from "../../../shared/schemas";
import type { BackendRuntimeInfo } from "../state";
import { convexApi } from "./convexApi";
import { convexClient } from "./connection";
import { isOnDevice } from "./gamePlace";

// One list, so a store holding it sees no change when offline asks again.
const NO_GAMES: ActiveGameSummary[] = [];

export type ServerConfig = {
  identityEnabled?: boolean;
  backendRuntime?: BackendRuntimeInfo;
};

/**
 * What the server says about games, whatever the app's connection: with no
 * server (offline) there are no online games and no server settings, and a
 * game on the device is never the server's to know about. Callers ask without
 * checking which case they are in.
 */
export const onlineGames = {
  /** The games the player sits in online, wherever each one stands. */
  active: async (): Promise<ActiveGameSummary[]> =>
    convexClient ? convexClient.query(convexApi.lobby.myGames, {}) : NO_GAMES,
  /** Online play always signs in, if only without an address in development. */
  config: async (): Promise<ServerConfig> =>
    convexClient ? { identityEnabled: true } : {},
  /**
   * False only when the server says it doesn't have the game; the device's
   * table answers for its own games when they are opened.
   */
  exists: async (gameId: string): Promise<boolean> => {
    if (!convexClient || isOnDevice(gameId)) return true;
    const result = await convexClient.query(convexApi.games.view, { gameId });
    return result.ok || result.code !== "game-not-found";
  },
};
