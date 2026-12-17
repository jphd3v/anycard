import type {
  ClientIntent,
  GameEvent,
  PersistedExecutedIntent,
  GameState,
} from "../../shared/schemas.js";
import { applyShuffleToState } from "./shuffler.js";
import { applyEvent, foldEvents } from "./event-application.js";

/** Who runs a seat right now. Live session state, never part of the log. */
type SeatControl = {
  bot: boolean;
};

/**
 * Everything the server holds about one game in memory. `derived` caches what
 * is computed from `initial` and `events`: appending events folds only them
 * onto it, any other change drops it. Seat control is laid over the folded
 * state, so changing it refolds nothing.
 */
type GameRecord = {
  initial: GameState;
  events: GameEvent[];
  seatControl: Map<string, SeatControl>;
  viewSalt: string;
  executedIntents: PersistedExecutedIntent[];
  /** How much of the log and journal came from a save rather than this run. */
  importedEventCount: number;
  importedExecutedIntentCount: number;
  finishedAt: number | null;
  /** When the game last changed, for closing the one left alone longest. */
  changedAt: number;
  derived: {
    folded: GameState;
    turn: TurnCount;
    /** `folded` with seat control applied; dropped when seat control changes. */
    state: GameState | null;
  } | null;
};

const games = new Map<string, GameRecord>();

/** A game's history as saves and the game log need it. */
export type GameHistory = {
  initialState: GameState;
  events: GameEvent[];
  executedIntents: PersistedExecutedIntent[];
  importedEventCount: number;
  importedExecutedIntentCount: number;
};

export type PersistenceChangeType = "upsert" | "delete";
type PersistenceChangeListener = (
  gameId: string,
  changeType: PersistenceChangeType
) => void;
type GameClosedListener = (gameId: string) => void;

export type GameStoreOptions = {
  finishedGameTtlMs: number;
  maxActiveGames: number;
  /** Reports listener failures and skipped journal entries. */
  warn: (message: string, details: Record<string, unknown>) => void;
};

let storeOptions: GameStoreOptions = {
  finishedGameTtlMs: 15 * 60 * 1000,
  maxActiveGames: 100,
  warn: () => {},
};

/** Hosts set their limits and logger once, before creating games. */
export function configureGameStore(options: Partial<GameStoreOptions>): void {
  storeOptions = { ...storeOptions, ...options };
}

function randomSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    ""
  );
}

const persistenceChangeListeners = new Set<PersistenceChangeListener>();
const gameClosedListeners = new Set<GameClosedListener>();

function notifyPersistenceChange(
  gameId: string,
  changeType: PersistenceChangeType
): void {
  for (const listener of persistenceChangeListeners) {
    try {
      listener(gameId, changeType);
    } catch (error) {
      storeOptions.warn("[state] persistence change listener failed", {
        gameId,
        changeType,
        error,
      });
    }
  }
}

export function registerPersistenceChangeListener(
  listener: PersistenceChangeListener
): () => void {
  persistenceChangeListeners.add(listener);
  return () => {
    persistenceChangeListeners.delete(listener);
  };
}

/**
 * Called once whenever a game leaves memory (closed or trimmed after
 * finishing), so modules holding their own per-game caches can drop them.
 */
export function onGameClosed(listener: GameClosedListener): () => void {
  gameClosedListeners.add(listener);
  return () => {
    gameClosedListeners.delete(listener);
  };
}

function forgetGame(gameId: string): void {
  games.delete(gameId);
  notifyPersistenceChange(gameId, "delete");
  for (const listener of gameClosedListeners) {
    try {
      listener(gameId);
    } catch (error) {
      storeOptions.warn("[state] game closed listener failed", {
        gameId,
        error,
      });
    }
  }
}

function changed(gameId: string, record: GameRecord): void {
  record.derived = null;
  record.changedAt = Date.now();
  notifyPersistenceChange(gameId, "upsert");
}

/** Who holds the turn and how many times it has passed to a seat. */
export type TurnCount = { currentPlayerId: string | null; turnNumber: number };

export function startingTurn(initialState: GameState): TurnCount {
  const currentPlayerId = initialState.currentPlayer ?? null;
  return { currentPlayerId, turnNumber: currentPlayerId ? 1 : 0 };
}

export function countTurns(from: TurnCount, events: GameEvent[]): TurnCount {
  let { currentPlayerId, turnNumber } = from;
  for (const event of events) {
    if (event.type !== "set-current-player") continue;
    if (event.player === currentPlayerId) continue;

    currentPlayerId = event.player;
    if (currentPlayerId) {
      turnNumber = turnNumber === 0 ? 1 : turnNumber + 1;
    }
  }

  return { currentPlayerId, turnNumber };
}

/**
 * The cached projection is handed to every caller until the log changes, so
 * its top-level containers are frozen to make accidental mutation throw.
 */
function freezeProjection(state: GameState): GameState {
  Object.freeze(state.cards);
  Object.freeze(state.piles);
  Object.freeze(state.players);
  return Object.freeze(state);
}

function withSeatControl(
  state: GameState,
  seatControl: Map<string, SeatControl>
): GameState {
  if (seatControl.size === 0) return state;
  return {
    ...state,
    players: state.players.map((player) => {
      const control = seatControl.get(player.id);
      return control ? { ...player, ...control } : player;
    }),
  };
}

function derive(record: GameRecord): { state: GameState; turnNumber: number } {
  record.derived ??= {
    folded: freezeProjection(foldEvents(record.initial, record.events)),
    turn: countTurns(startingTurn(record.initial), record.events),
    state: null,
  };
  record.derived.state ??= freezeProjection(
    withSeatControl(record.derived.folded, record.seatControl)
  );
  return {
    state: record.derived.state,
    turnNumber: record.derived.turn.turnNumber,
  };
}

export function getViewSalt(gameId: string): string {
  const salt = games.get(gameId)?.viewSalt;
  if (!salt) {
    throw new Error(`Missing view salt for game ${gameId}`);
  }
  return salt;
}

export function getAllGameIds(): string[] {
  return Array.from(games.keys());
}

export function isGameFinished(gameId: string): boolean {
  return games.get(gameId)?.finishedAt != null;
}

export function isGameStoreFull(): boolean {
  return games.size >= storeOptions.maxActiveGames;
}

/** When the game last changed, in ms; 0 for an unknown game. */
export function lastChangedAt(gameId: string): number {
  return games.get(gameId)?.changedAt ?? 0;
}

export function initGame(state: GameState) {
  const { maxActiveGames } = storeOptions;
  if (games.size >= maxActiveGames) {
    throw new Error(
      `Max active games (${maxActiveGames}) reached; refusing to create new game`
    );
  }

  games.set(state.gameId, {
    initial: JSON.parse(JSON.stringify(state)) as GameState,
    events: [],
    seatControl: new Map(),
    viewSalt: randomSalt(),
    executedIntents: [],
    importedEventCount: 0,
    importedExecutedIntentCount: 0,
    finishedAt: null,
    changedAt: Date.now(),
    derived: null,
  });
  notifyPersistenceChange(state.gameId, "upsert");
}

export function getEvents(gameId: string): GameEvent[] {
  return games.get(gameId)?.events ?? [];
}

export function getGameHistory(gameId: string): GameHistory | null {
  const record = games.get(gameId);
  if (!record) return null;
  const initialState = withSeatControl(record.initial, record.seatControl);
  return {
    initialState: JSON.parse(JSON.stringify(initialState)) as GameState,
    events: [...record.events],
    executedIntents: [...record.executedIntents],
    importedEventCount: record.importedEventCount,
    importedExecutedIntentCount: record.importedExecutedIntentCount,
  };
}

export function appendEvent(gameId: string, event: GameEvent) {
  appendEvents(gameId, [event]);
}

/** Appends a batch as one change: one projection refresh, one autosave. */
export function appendEvents(gameId: string, events: GameEvent[]) {
  const record = games.get(gameId);
  if (!record || events.length === 0) return;
  record.events.push(...events);

  if (events.some((event) => event.type === "set-winner")) {
    record.finishedAt = Date.now();
  }
  // Folding only the new events keeps a move's cost independent of how long
  // the game has run; refolding the whole log made long matches quadratic.
  const before = record.derived;
  changed(gameId, record);
  if (before) {
    record.derived = {
      folded: freezeProjection(events.reduce(applyEvent, before.folded)),
      turn: countTurns(before.turn, events),
      state: null,
    };
  }
}

function appendExecutedIntent(
  gameId: string,
  intent: PersistedExecutedIntent
): void {
  const record = games.get(gameId);
  if (!record) return;
  record.executedIntents.push(intent);
  notifyPersistenceChange(gameId, "upsert");
}

export function appendExecutedIntentFromClientIntent(
  gameId: string,
  intent: ClientIntent,
  turnNumber: number
): void {
  const timestamp = new Date().toISOString();

  if (intent.type === "action") {
    appendExecutedIntent(gameId, {
      type: "action",
      playerId: intent.playerId,
      action: intent.action,
      turnNumber,
      timestamp,
    });
    return;
  }

  if (intent.cardId !== undefined) {
    appendExecutedIntent(gameId, {
      type: "move",
      playerId: intent.playerId,
      fromPileId: intent.fromPileId,
      toPileId: intent.toPileId,
      cardId: intent.cardId,
      ...(typeof intent.targetIndex === "number"
        ? { targetIndex: intent.targetIndex }
        : {}),
      turnNumber,
      timestamp,
    });
    return;
  }

  if (Array.isArray(intent.cardIds) && intent.cardIds.length > 0) {
    appendExecutedIntent(gameId, {
      type: "move",
      playerId: intent.playerId,
      fromPileId: intent.fromPileId,
      toPileId: intent.toPileId,
      cardIds: [...intent.cardIds],
      ...(typeof intent.targetIndex === "number"
        ? { targetIndex: intent.targetIndex }
        : {}),
      turnNumber,
      timestamp,
    });
    return;
  }

  storeOptions.warn(
    "[state] Skipped executed-intent journal entry for invalid move intent shape.",
    { gameId, intentType: intent.type }
  );
}

function restart(gameId: string, record: GameRecord, initial: GameState) {
  record.initial = initial;
  record.events = [];
  record.executedIntents = [];
  record.importedEventCount = 0;
  record.importedExecutedIntentCount = 0;
  record.finishedAt = null;
  changed(gameId, record);
}

export function resetGame(gameId: string) {
  const record = games.get(gameId);
  if (!record) {
    throw new Error(`Game ${gameId} not initialized`);
  }
  restart(gameId, record, record.initial);
}

export function resetGameWithSeed(gameId: string, seed: string): boolean {
  const record = games.get(gameId);
  if (!record) {
    return false;
  }

  const snapshot: GameState = JSON.parse(JSON.stringify(record.initial));
  restart(gameId, record, applyShuffleToState(snapshot, seed));
  return true;
}

export function closeGame(gameId: string): boolean {
  if (!games.has(gameId)) {
    return false;
  }
  forgetGame(gameId);
  return true;
}

export function trimFinishedGamesNow() {
  const now = Date.now();

  for (const [gameId, record] of games.entries()) {
    if (
      record.finishedAt !== null &&
      now - record.finishedAt > storeOptions.finishedGameTtlMs
    ) {
      forgetGame(gameId);
    }
  }
}

/**
 * The current state, folded from the log once per change and shared by every
 * caller until the next one. Treat it as read-only.
 */
export function projectState(gameId: string): GameState | null {
  const record = games.get(gameId);
  return record ? derive(record).state : null;
}

/**
 * How many times the turn has passed to a seat, counted from the log, so a
 * live game and the same game restored from a save agree.
 */
export function getHumanTurnNumber(gameId: string): number {
  const record = games.get(gameId);
  return record ? derive(record).turnNumber : 0;
}

/**
 * Changes who runs a seat. Rule modules and authorizers see it at once; the
 * log is untouched, so the folded state is reused. Saves keep bot
 * seats, so the change is still offered to persistence.
 */
export function setSeatBot(
  gameId: string,
  playerId: string,
  bot: boolean
): boolean {
  const record = games.get(gameId);
  if (!record) return false;
  if (!record.initial.players.some((player) => player.id === playerId)) {
    return false;
  }

  record.seatControl.set(playerId, { bot });
  if (record.derived) record.derived.state = null;
  notifyPersistenceChange(gameId, "upsert");
  return true;
}
