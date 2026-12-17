import type { SavedGame } from "../../../shared/schemas";

/**
 * Where the worker keeps games on the device. Records come back exactly as
 * they were stored, whatever their format, so a version that cannot read one
 * still leaves it intact.
 */
export type LocalSaveStore = {
  get(gameId: string): Promise<unknown>;
  put(save: SavedGame): Promise<void>;
  /** Keeps a copy of a record that no longer replays in full. */
  keep(gameId: string, record: unknown): Promise<void>;
  /** Deletes the games' records and every copy kept aside of them. */
  remove(gameIds: string[]): Promise<void>;
};

const DB_NAME = "anycard";
const GAMES = "games";
const KEPT = "kept";

function done(request: IDBRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

/** Games in IndexedDB: one record per game, plus copies kept aside. */
export function indexedDbSaveStore(): LocalSaveStore {
  let opened: Promise<IDBDatabase> | null = null;
  const db = () => {
    opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(GAMES);
        request.result.createObjectStore(KEPT, { autoIncrement: true });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return opened;
  };

  return {
    async get(gameId) {
      const store = (await db()).transaction(GAMES).objectStore(GAMES);
      return done(store.get(gameId));
    },
    async put(save) {
      const transaction = (await db()).transaction(GAMES, "readwrite");
      transaction.objectStore(GAMES).put(save, save.gameId);
      await committed(transaction);
    },
    async keep(gameId, record) {
      const transaction = (await db()).transaction(KEPT, "readwrite");
      transaction
        .objectStore(KEPT)
        .add({ gameId, keptAt: new Date().toISOString(), record });
      await committed(transaction);
    },
    async remove(gameIds) {
      const ids = new Set(gameIds);
      const transaction = (await db()).transaction([GAMES, KEPT], "readwrite");
      const games = transaction.objectStore(GAMES);
      ids.forEach((id) => games.delete(id));
      const cursor = transaction.objectStore(KEPT).openCursor();
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) return;
        if (ids.has((at.value as { gameId?: string }).gameId ?? "")) {
          at.delete();
        }
        at.continue();
      };
      await committed(transaction);
    },
  };
}

let pageSaves: LocalSaveStore | null = null;

/** Deletes games kept on this device, from the page rather than the worker. */
export function deleteDeviceGames(gameIds: string[]): void {
  if (gameIds.length === 0) return;
  pageSaves ??= indexedDbSaveStore();
  pageSaves.remove(gameIds).catch((err: unknown) => {
    console.error("[local] Failed to delete saved games", err);
  });
}

/** Games in memory, for tests. */
export function memorySaveStore(): LocalSaveStore & {
  games: Map<string, unknown>;
  kept: Array<{ gameId: string; record: unknown }>;
} {
  const games = new Map<string, unknown>();
  const kept: Array<{ gameId: string; record: unknown }> = [];
  return {
    games,
    kept,
    get: async (gameId) => structuredClone(games.get(gameId)),
    put: async (save) => {
      games.set(save.gameId, structuredClone(save));
    },
    keep: async (gameId, record) => {
      kept.push({ gameId, record: structuredClone(record) });
    },
    remove: async (gameIds) => {
      gameIds.forEach((id) => games.delete(id));
      const left = kept.filter((entry) => !gameIds.includes(entry.gameId));
      kept.splice(0, kept.length, ...left);
    },
  };
}
