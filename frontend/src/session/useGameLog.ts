import { useMemo } from "react";
import { useStore } from "jotai";
import { serverConnection } from "../connection/connection";
import { gameLogAtom, gameLogFailedAtom, gameLogVisibleAtom } from "../state";
import { createGameLog, type GameLog, type GameLogStore } from "./gameLog";

type JotaiStore = ReturnType<typeof useStore>;

/** The game log's state as the atoms the log panel renders. */
export function atomGameLogStore(store: JotaiStore): GameLogStore {
  return {
    get: () => ({
      gameLog: store.get(gameLogAtom),
      visible: store.get(gameLogVisibleAtom),
      failed: store.get(gameLogFailedAtom),
    }),
    update: (patch) => {
      if (patch.gameLog) store.set(gameLogAtom, patch.gameLog);
      if (patch.visible !== undefined) {
        store.set(gameLogVisibleAtom, patch.visible);
      }
      if (patch.failed !== undefined) {
        store.set(gameLogFailedAtom, patch.failed);
      }
    },
  };
}

/** The game log bound to the app's server connection and atom store. */
export function useGameLog(): GameLog {
  const store = useStore();
  return useMemo(
    () =>
      createGameLog({
        connection: serverConnection,
        store: atomGameLogStore(store),
      }),
    [store]
  );
}
