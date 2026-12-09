import {
  SAVED_GAME_FORMAT,
  SavedGameSchema,
  type SavedGame,
} from "../../../shared/schemas.js";
import {
  closeGame,
  projectState,
  registerPersistenceChangeListener,
} from "../state.js";
import { restoreSavedGame, savedGameOf } from "./saved-games.js";

/**
 * Keeping games (docs/adr/0006): every game is written after each change and
 * restored by replaying its moves. A record this version can't read is left
 * as it is; one that replays only in part is copied aside in full before the
 * shorter game is ever written over it. The same policy for every store: the
 * device's IndexedDB, the server's Supabase and memory in tests.
 */

/** Where games are written. Records are stored exactly as given. */
export type GameStore = {
  put(save: SavedGame): Promise<void>;
  /** Keeps a copy of a record, as stored, that nothing overwrites. */
  keep(gameId: string, record: unknown): Promise<void>;
};

export type RestoreOutcome =
  | {
      ok: true;
      gameId: string;
      /** Moves replayed; fewer than `total` when the rules refused one. */
      applied: number;
      total: number;
    }
  | {
      ok: false;
      /** `newer-format`: saved by a later version; `failed`: it could not be opened. */
      reason: "newer-format" | "unreadable" | "failed";
      gameId?: string;
      error?: unknown;
    };

export type GameKeeper = {
  /**
   * Brings a stored record back into memory. `restored` runs after the replay
   * and before anything is written, for what the store keeps beside the game.
   * A game already in memory is left as it is.
   */
  restore(
    record: unknown,
    restored?: (save: SavedGame) => void
  ): Promise<RestoreOutcome>;
  /** Writes the game now, as when something saved beside it changed. */
  save(gameId: string): void;
  /** Stops writing changes. */
  stop(): void;
};

export type GameKeeperOptions = {
  onSaved?: (gameId: string, savedAt: string) => void;
  onSaveFailed?: (gameId: string, error: unknown) => void;
};

/** Starts writing every change of every game in memory to `store`. */
export function keepGames(
  store: GameStore,
  { onSaved, onSaveFailed }: GameKeeperOptions = {}
): GameKeeper {
  // A replay changes the game move by move; nothing is written until it is
  // done, so a partial replay never overwrites the full record.
  const restoring = new Set<string>();
  // One write per game at a time. A change during a write is read at once
  // and written next: the game may have left memory by the time the write
  // ends (closed to make room), and its last moves must not go with it.
  const writing = new Set<string>();
  const next = new Map<string, SavedGame>();

  const save = async (gameId: string): Promise<void> => {
    if (restoring.has(gameId)) return;
    if (writing.has(gameId)) {
      const record = savedGameOf(gameId);
      if (record) next.set(gameId, record);
      return;
    }
    let record: SavedGame | undefined = savedGameOf(gameId) ?? undefined;
    if (!record) return;
    writing.add(gameId);
    try {
      while (record) {
        await store.put(record);
        onSaved?.(gameId, record.savedAt);
        record = next.get(gameId);
        next.delete(gameId);
      }
    } catch (error) {
      next.delete(gameId);
      onSaveFailed?.(gameId, error);
    } finally {
      writing.delete(gameId);
    }
  };

  const stop = registerPersistenceChangeListener((gameId, change) => {
    if (change === "upsert") void save(gameId);
  });

  const restore: GameKeeper["restore"] = async (record, restored) => {
    const parsed = SavedGameSchema.safeParse(record);
    if (!parsed.success) {
      const format = (record as { format?: unknown } | null)?.format;
      return {
        ok: false,
        reason:
          typeof format === "number" && format > SAVED_GAME_FORMAT
            ? "newer-format"
            : "unreadable",
      };
    }
    const saved = parsed.data;
    const { gameId } = saved;
    const total = saved.moves.length;
    if (projectState(gameId))
      return { ok: true, gameId, applied: total, total };

    restoring.add(gameId);
    try {
      const { applied, refused } = await restoreSavedGame(saved);
      if (refused !== undefined) await store.keep(gameId, record);
      restored?.(saved);
      restoring.delete(gameId);
      // The shorter game replaces the record only once the full one is kept.
      if (refused !== undefined) void save(gameId);
      return { ok: true, gameId, applied, total };
    } catch (error) {
      closeGame(gameId);
      return { ok: false, reason: "failed", gameId, error };
    } finally {
      restoring.delete(gameId);
    }
  };

  return { restore, save: (gameId) => void save(gameId), stop };
}
