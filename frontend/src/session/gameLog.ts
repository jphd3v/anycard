import type { GameLogEntry } from "../../../shared/schemas";
import type { ServerConnection } from "../connection/serverConnection";

/**
 * The game log as viewers read it: the server's move-by-move game log. One
 * module fetches, clears and groups it, so every way in (the menu, a game
 * ending, a new game's first deal, leaving the game) leaves the same state.
 * The state sits behind a store port: atoms the panel renders in the app, a
 * plain object in tests.
 */

export type GameLogState = {
  gameLog: GameLogEntry[];
  visible: boolean;
  /** The log could not be fetched; the panel says so. */
  failed: boolean;
};

export type GameLogStore = {
  get(): GameLogState;
  update(patch: Partial<GameLogState>): void;
};

export type GameLogPorts = {
  connection: Pick<ServerConnection, "request">;
  store: GameLogStore;
};

export interface GameLog {
  /** Fetches the log, then shows the panel, which says if that failed. */
  open(gameId: string): Promise<void>;
  close(): void;
  /** Fetches the game log again, e.g. after a move while the panel is open. */
  refresh(gameId: string): Promise<void>;
  /** Forgets the log: the game ended, a new one started, or we left. */
  clear(): void;
}

export async function requestGameLog(
  connection: Pick<ServerConnection, "request">,
  gameId: string
): Promise<GameLogEntry[]> {
  const ack = await connection.request("game:get-log", { gameId });
  if (!ack.ok) throw new Error(ack.message);
  return ack.entries;
}

export function createGameLog({ connection, store }: GameLogPorts): GameLog {
  return {
    async open(gameId) {
      try {
        store.update({
          gameLog: await requestGameLog(connection, gameId),
          visible: true,
          failed: false,
        });
      } catch (err) {
        console.warn("Failed to fetch the game log:", err);
        store.update({ visible: true, failed: true });
      }
    },

    close() {
      store.update({ visible: false });
    },

    async refresh(gameId) {
      try {
        store.update({
          gameLog: await requestGameLog(connection, gameId),
          failed: false,
        });
      } catch (err) {
        console.warn("Failed to refresh the game log:", err);
      }
    },

    clear() {
      store.update({ gameLog: [] });
    },
  };
}

export type LogTurn = {
  turnNumber: number;
  playerId: string | null;
  entries: GameLogEntry[];
};

/** Groups the log by turn, in log order. */
export function groupLogByTurn(gameLog: GameLogEntry[]): LogTurn[] {
  const turns = new Map<number, LogTurn>();
  for (const entry of [...gameLog].sort((a, b) => a.index - b.index)) {
    let turn = turns.get(entry.turnNumber);
    if (!turn) {
      turn = { turnNumber: entry.turnNumber, playerId: null, entries: [] };
      turns.set(entry.turnNumber, turn);
    }
    turn.playerId ??= entry.actorId ?? null;
    turn.entries.push(entry);
  }
  return [...turns.values()].sort((a, b) => a.turnNumber - b.turnNumber);
}
