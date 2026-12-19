import { isOver } from "../../../shared/outcome.js";
import type {
  GameErrorCode,
  SeatStatusEvent,
} from "../../../shared/schemas.js";
import { projectState, setSeatBot } from "../state.js";
import * as seatHolders from "./seat-holders.js";
import { runSeatControlChange } from "./intent-pipeline.js";
import {
  enter,
  getConnection,
  isSeatOccupied,
  leave as leavePresence,
  seatOccupantId,
  seatOwnerLabel,
  stopWatching,
  watch as watchPresence,
} from "./presence.js";
import { cancelAbandonedClose, scheduleCloseIfAbandoned } from "./tables.js";
import {
  refuseBotChange,
  refuseSeatTaking,
  seatStatusOf,
} from "./table-rules.js";
import { phrase, type Text } from "../../../shared/phrase.js";

/**
 * Seating decides who controls each seat: the person who holds it
 * (seat-holders.ts), whether they are connected now (Presence), or a bot.
 * Every operation keeps those consistent with each other and returns an
 * outcome the transport turns into messages; bot flag changes run in the
 * intent pipeline's per-game queue. Anyone seated in a game may do what its
 * seats allow; there is no host.
 */

export type SeatingIdentity = {
  userId: string | null;
  userName?: string | null;
  guestId: string | null;
};

export type SeatingRefusal = {
  ok: false;
  message: Text;
  code?: GameErrorCode;
  /** The requester's seat picture is stale; resend it. */
  resendSeats?: boolean;
};

function refuse(
  message: Text,
  code?: GameErrorCode,
  resendSeats?: boolean
): SeatingRefusal {
  return {
    ok: false,
    message,
    ...(code ? { code } : {}),
    ...(resendSeats ? { resendSeats } : {}),
  };
}

/**
 * What everyone in a game sees about its seats; without `ownerLabels`, not
 * who holds them.
 */
export function seatStatus(
  gameId: string,
  { ownerLabels = true }: { ownerLabels?: boolean } = {}
): SeatStatusEvent {
  const snapshot = projectState(gameId);
  if (!snapshot) return { gameId, seed: undefined, seats: [] };
  return seatStatusOf(snapshot, {
    isOccupied: (player) => isSeatOccupied(gameId, player),
    ...(ownerLabels
      ? { ownerLabel: (seatId: string) => seatOwnerLabel(gameId, seatId) }
      : {}),
  });
}

/** Lobby watching before joining. Returns a different game no longer watched. */
export function watch(
  connectionId: string,
  gameId: string
): { stoppedWatching?: string } {
  const stoppedWatching = stopWatching(connectionId);
  watchPresence(connectionId, gameId);
  return {
    stoppedWatching: stoppedWatching !== gameId ? stoppedWatching : undefined,
  };
}

export type TakeSeatOutcome =
  | {
      ok: true;
      /** A game the connection was watching and no longer is. */
      stoppedWatching?: string;
      /** An older connection that held the seat and was dropped from the game. */
      displaced?: string;
      /** The game the connection was in before, if different; its seats changed. */
      left?: string;
    }
  | SeatingRefusal;

/**
 * Seats a connection as a player: a free seat becomes the person's, and the
 * person who holds a seat gets back into it. A newer connection takes the
 * seat from an older one, as when a refreshed browser comes back before the
 * old connection times out.
 */
export function takeSeat(
  connectionId: string,
  request: {
    gameId: string;
    seatId: string;
    identity: SeatingIdentity;
  }
): TakeSeatOutcome {
  const { gameId, seatId, identity } = request;
  const state = projectState(gameId);
  if (!state)
    return refuse(
      phrase("This game can no longer be found."),
      "game-not-found"
    );

  cancelAbandonedClose(gameId);

  const refusal = refuseSeatTaking(state, seatId);
  if (refusal) return refusal;

  const held = seatHolders.hold(gameId, seatId, identity);
  if (!held.ok) {
    return refuse(
      held.reason === "no-identity"
        ? phrase("Something went wrong. Please restart the app and try again.")
        : phrase("Someone else is sitting there."),
      "join-rejected",
      true
    );
  }

  const stoppedWatching = stopWatching(connectionId);
  const { previous, displaced } = enter(connectionId, {
    gameId,
    playerId: seatId,
    userId: identity.userId,
    userName: identity.userName ?? null,
    guestId: identity.guestId,
  });

  return {
    ok: true,
    stoppedWatching: stoppedWatching !== gameId ? stoppedWatching : undefined,
    displaced: displaced?.id,
    left: previous && previous.gameId !== gameId ? previous.gameId : undefined,
  };
}

/**
 * The connection leaves the game it joined or watched. The seat stays its
 * holder's; they are away until they come back.
 */
export function leave(connectionId: string): {
  left?: string;
  seatsChanged: string[];
} {
  const watchedGameId = stopWatching(connectionId);
  const entry = getConnection(connectionId);
  if (!entry) {
    if (!watchedGameId) return { seatsChanged: [] };
    scheduleCloseIfAbandoned(watchedGameId);
    return { left: watchedGameId, seatsChanged: [] };
  }

  const { gameId } = entry;
  leavePresence(connectionId);
  scheduleCloseIfAbandoned(gameId);
  return { left: gameId, seatsChanged: [gameId] };
}

/** Like `leave`, for every game the connection was part of. */
export function connectionLost(connectionId: string): {
  seatsChanged: string[];
} {
  const { entry, watchedGameId } = leavePresence(connectionId);
  const seatsChanged = new Set<string>();
  if (entry) {
    scheduleCloseIfAbandoned(entry.gameId);
    seatsChanged.add(entry.gameId);
  } else if (watchedGameId) {
    scheduleCloseIfAbandoned(watchedGameId);
  }
  return { seatsChanged: [...seatsChanged] };
}

/**
 * Hands a seat to a bot or back to people. A seated person blocks the change.
 * The holder keeps a seat a bot plays: the bot stands in until they return
 * (`returnToHolder`).
 */
export async function setBot(request: {
  gameId: string;
  seatId: string;
  bot: boolean;
}): Promise<{ ok: true; scheduleAi: boolean } | SeatingRefusal> {
  const { gameId, seatId, bot } = request;

  const state = projectState(gameId);
  if (!state)
    return refuse(
      phrase("This game can no longer be found."),
      "game-not-found"
    );
  const checked: { refusal?: SeatingRefusal } = {};
  const updated = await runSeatControlChange(gameId, async (current) => {
    const refusal = refuseBotChange(current, {
      seatId,
      bot,
      occupied: Boolean(seatOccupantId(gameId, seatId)),
    });
    if (refusal) {
      checked.refusal = refuse(refusal);
      return false;
    }
    return setSeatBot(gameId, seatId, bot);
  });
  if (checked.refusal) return checked.refusal;
  if (!updated) return refuse(phrase("Failed to update AI status"));
  return { ok: true, scheduleAi: bot };
}

/**
 * The person who holds a seat a bot is playing takes it back. Returns whether
 * the seat changed; anyone else is left to `takeSeat`, which refuses them.
 */
export async function returnToHolder(request: {
  gameId: string;
  seatId: string;
  identity: SeatingIdentity;
}): Promise<boolean> {
  const { gameId, seatId, identity } = request;
  if (seatHolders.seatHeldBy(gameId, identity) !== seatId) return false;
  return runSeatControlChange(gameId, (current) => {
    const seat = current.players.find((player) => player.id === seatId);
    if (!seat?.bot || isOver(current)) return false;
    return setSeatBot(gameId, seatId, false);
  });
}

/**
 * Gives every open seat (nobody holds it, no bot plays it) to the backend
 * AI. Anyone seated in the game may ask.
 */
export async function fillWithBots(
  connectionId: string,
  gameId: string
): Promise<{ ok: true; filled: string[] } | SeatingRefusal> {
  const connection = getConnection(connectionId);
  if (!connection || connection.gameId !== gameId) {
    return refuse(phrase("You aren't at this table."), "not-joined");
  }
  if (!projectState(gameId))
    return refuse(
      phrase("This game can no longer be found."),
      "game-not-found"
    );
  const filled: string[] = [];
  await runSeatControlChange(gameId, (current) => {
    if (isOver(current)) return false;
    for (const seat of current.players) {
      if (seat.bot) continue;
      if (seatHolders.holderOf(gameId, seat.id)) continue;
      if (seatOccupantId(gameId, seat.id)) continue;
      if (setSeatBot(gameId, seat.id, true)) filled.push(seat.id);
    }
    return filled.length > 0;
  });
  return { ok: true, filled };
}

/**
 * A signed-in connection signed out: it is no longer in the family, so it
 * leaves the table. The seat stays the member's for when they sign back in.
 */
export function signOut(connectionId: string): { seatsChanged: string[] } {
  const { entry, watchedGameId } = leavePresence(connectionId);
  if (watchedGameId) scheduleCloseIfAbandoned(watchedGameId);
  if (!entry) return { seatsChanged: [] };
  scheduleCloseIfAbandoned(entry.gameId);
  return { seatsChanged: [entry.gameId] };
}
