import { closeGame, projectState } from "../../../backend/src/state.js";
import { keepGames } from "../../../backend/src/session/kept-games.js";
import {
  createTableHost,
  type GameNotFound,
} from "../../../backend/src/session/table-host.js";
import type { LocalSaveStore } from "./saveStore";
import { newDeviceGameId } from "../connection/gamePlace";
import { phrase, type Text } from "../../../shared/phrase";

/** Sends one server event to the page. */
export type EmitEvent = (name: string, payload?: unknown) => void;

/**
 * The table on this device: the Table host the server runs, with the device
 * as its one connection and games kept in the device's store. One game is in
 * memory at a time; the one the device moves away from stays in its save.
 */
export type LocalTable = {
  command(name: string, args: unknown[]): void;
  request(name: string, payload: unknown): unknown;
};

const DEVICE = "device";

export type LocalTableOptions = {
  /** Where every game is kept; without one, games last only in memory. */
  saves?: Omit<LocalSaveStore, "remove">;
};

export function createLocalTable(
  emit: EmitEvent,
  { saves }: LocalTableOptions = {}
): LocalTable {
  const status = (message: Text, tone: "warning" | "error") =>
    emit("game:status", { message, tone, source: "app" });

  const keeper = saves
    ? keepGames(saves, {
        onSaveFailed: (_id, err) => {
          console.error("[local] Failed to save the game", err);
          status(
            phrase("This game could not be saved on the device."),
            "error"
          );
        },
      })
    : null;

  /** Games whose save is on the device but can't be opened, and why. */
  const unreadable = new Map<string, Text>();

  const restore = async (id: string): Promise<GameNotFound | null> => {
    const record = keeper ? await saves!.get(id) : undefined;
    if (record !== undefined && keeper) {
      const outcome = await keeper.restore(record);
      if (outcome.ok) {
        if (outcome.applied < outcome.total) {
          status(
            phrase(
              "This game was saved by an earlier version. It continues from move {applied} of {total}; the full record stays on the device.",
              { applied: outcome.applied, total: outcome.total }
            ),
            "warning"
          );
        }
        return null;
      }
      if (outcome.reason === "failed") {
        console.error("[local] Failed to restore a saved game", outcome.error);
      }
      unreadable.set(
        id,
        outcome.reason === "newer-format"
          ? phrase(
              "This game was saved by a newer version of AnyCard. Update the app to open it."
            )
          : outcome.reason === "failed"
            ? phrase(
                "This saved game could not be opened. It stays on the device."
              )
            : phrase(
                "This saved game could not be read. It stays on the device."
              )
      );
    }
    const reason = unreadable.get(id);
    return reason
      ? { message: reason, code: "save-unreadable" }
      : {
          message: phrase("This game can no longer be found."),
          code: "game-not-found",
        };
  };

  const restoring = new Map<string, Promise<GameNotFound | null>>();
  /** Brings the game into memory from its save if it isn't there. */
  const findGame = (id: string): Promise<GameNotFound | null> => {
    if (projectState(id)) return Promise.resolve(null);
    let pending = restoring.get(id);
    if (!pending) {
      pending = restore(id).finally(() => restoring.delete(id));
      restoring.set(id, pending);
    }
    return pending;
  };

  let room: string | null = null;
  let lastGame: string | null = null;

  const host = createTableHost({
    transport: {
      send: (_connectionId, event, payload) => emit(event, payload),
      sendToGame: (gameId, event, payload) => {
        if (gameId === room) emit(event, payload);
      },
      sendToAll: (event, payload) => emit(event, payload),
      connectionsIn: async (gameId) => (gameId === room ? [DEVICE] : []),
      enterRoom: async (_connectionId, gameId) => {
        room = gameId;
        if (lastGame && lastGame !== gameId) closeGame(lastGame);
        lastGame = gameId;
      },
      leaveRoom: (_connectionId, gameId) => {
        if (room === gameId) room = null;
      },
      isInRoom: (_connectionId, gameId) => room === gameId,
      closeRoom: (gameId) => {
        if (room === gameId) room = null;
      },
    },
    identityOf: () => ({ userId: null, userName: null, guestId: DEVICE }),
    findGame,
    newGameId: newDeviceGameId,
    ownerLabels: false,
  });

  return {
    command(name, args) {
      void host.command(DEVICE, name, args);
    },
    request(name, payload) {
      return host.request(DEVICE, name, payload);
    },
  };
}
