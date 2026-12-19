import type { GameState } from "../../../shared/schemas.js";
import { holderOf } from "./seat-holders.js";
import { SPECTATOR_VIEW_ID } from "../view-ids.js";

/**
 * Presence tracks live connections: which connection is in which game, as what.
 * It owns three indexes that must stay consistent with each other (the
 * connection entry, the seat each player connection occupies, and lobby
 * watchers that have not joined yet); callers go through the operations
 * below instead of touching them.
 *
 * Who a seat belongs to is a separate concept (seat-holders.ts): its holder
 * keeps it while away, and presence says whether they are here now.
 */

/** A connection seated in a game; lobby watchers are tracked separately. */
export type Connection = {
  gameId: string;
  playerId: string;
  userId?: string | null;
  /** The name the player chose when joining the family. */
  userName?: string | null;
  guestId?: string | null;
};

const connections = new Map<string, Connection>();
const watchers = new Map<string, string>(); // connectionId -> gameId
const seatOccupants = new Map<string, string>(); // `${gameId}:${seatId}` -> connectionId

function seatKey(gameId: string, seatId: string): string {
  return `${gameId}:${seatId}`;
}

function vacateSeatHeldBy(connectionId: string, entry: Connection): void {
  const key = seatKey(entry.gameId, entry.playerId);
  if (seatOccupants.get(key) === connectionId) {
    seatOccupants.delete(key);
  }
}

export function getConnection(connectionId: string): Connection | undefined {
  return connections.get(connectionId);
}

/**
 * Seats a connection in a game. It takes the seat over from any other
 * connection holding it; that connection is removed and
 * returned as `displaced` so the caller can tell it and drop it from the room.
 */
export function enter(
  connectionId: string,
  next: Connection
): { previous?: Connection; displaced?: { id: string; entry?: Connection } } {
  const previous = connections.get(connectionId);
  let displaced: { id: string; entry?: Connection } | undefined;

  const occupantId = seatOccupants.get(seatKey(next.gameId, next.playerId));
  if (occupantId && occupantId !== connectionId) {
    const occupantEntry = connections.get(occupantId);
    if (occupantEntry) vacateSeatHeldBy(occupantId, occupantEntry);
    connections.delete(occupantId);
    displaced = { id: occupantId, entry: occupantEntry };
  }

  if (previous) vacateSeatHeldBy(connectionId, previous);
  watchers.delete(connectionId);
  connections.set(connectionId, next);
  seatOccupants.set(seatKey(next.gameId, next.playerId), connectionId);
  return { previous, displaced };
}

/** Removes a connection entirely and returns what it was doing. */
export function leave(connectionId: string): {
  entry?: Connection;
  watchedGameId?: string;
} {
  const entry = connections.get(connectionId);
  const watchedGameId = watchers.get(connectionId);
  if (entry) vacateSeatHeldBy(connectionId, entry);
  connections.delete(connectionId);
  watchers.delete(connectionId);
  return { entry, watchedGameId };
}

export function updateIdentity(
  connectionId: string,
  identity: Pick<Connection, "userId" | "userName" | "guestId">
): Connection | undefined {
  const entry = connections.get(connectionId);
  if (!entry) return undefined;
  const next = { ...entry, ...identity };
  connections.set(connectionId, next);
  return next;
}

/** Lobby watchers see seat status before joining; returns the game left behind. */
export function watch(
  connectionId: string,
  gameId: string
): string | undefined {
  const previous = watchers.get(connectionId);
  watchers.set(connectionId, gameId);
  return previous;
}

export function stopWatching(connectionId: string): string | undefined {
  const previous = watchers.get(connectionId);
  watchers.delete(connectionId);
  return previous;
}

export function hasAccess(connectionId: string, gameId: string): boolean {
  const entry = connections.get(connectionId);
  if (entry) return entry.gameId === gameId;
  return watchers.get(connectionId) === gameId;
}

/** The view id a connection sees a game as: its seat, or the public view. */
export function viewerIdFor(connectionId: string, gameId: string): string {
  const entry = connections.get(connectionId);
  if (entry && entry.gameId === gameId) return viewerIdOf(entry);
  return SPECTATOR_VIEW_ID;
}

export function viewerIdOf(entry: Connection): string {
  return entry.playerId;
}

export function seatOccupantId(
  gameId: string,
  seatId: string
): string | undefined {
  return seatOccupants.get(seatKey(gameId, seatId));
}

/** Seats count as occupied by a live player, an AI, or the person holding it. */
export function isSeatOccupied(
  gameId: string,
  seat: GameState["players"][number]
): boolean {
  return (
    seatOccupants.has(seatKey(gameId, seat.id)) ||
    seat.bot ||
    !!holderOf(gameId, seat.id)
  );
}

/** Who sits in a seat, as everyone at the table sees them. */
export function seatOwnerLabel(
  gameId: string,
  seatId: string
): string | undefined {
  return holderOf(gameId, seatId)?.name;
}

/**
 * Whether a person's seat has them at the table now: undefined for a bot
 * seat, "open" for a seat nobody holds yet, "away" for a holder with no live
 * connection in it.
 */
export function seatPresence(
  gameId: string,
  seat: GameState["players"][number]
): "here" | "away" | "open" | undefined {
  if (seat.bot) return undefined;
  if (seatOccupants.has(seatKey(gameId, seat.id))) return "here";
  return holderOf(gameId, seat.id) ? "away" : "open";
}

/** Anyone still looking at the game, including lobby watchers. */
export function hasConnectedHumans(gameId: string): boolean {
  for (const entry of connections.values()) {
    if (entry.gameId === gameId) return true;
  }
  for (const watchedGameId of watchers.values()) {
    if (watchedGameId === gameId) return true;
  }
  return false;
}

/** Drops every connection in a game and returns their ids. */
export function evictGame(gameId: string): string[] {
  const evicted: string[] = [];
  for (const [connectionId, entry] of connections.entries()) {
    if (entry.gameId !== gameId) continue;
    connections.delete(connectionId);
    evicted.push(connectionId);
  }
  for (const [connectionId, watchedGameId] of watchers.entries()) {
    if (watchedGameId !== gameId) continue;
    watchers.delete(connectionId);
    evicted.push(connectionId);
  }
  for (const key of seatOccupants.keys()) {
    if (key.startsWith(`${gameId}:`)) seatOccupants.delete(key);
  }
  return evicted;
}
