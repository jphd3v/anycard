/**
 * Who holds each seat of a game: the person who sat down there keeps it for
 * the life of the game, through reloads, lost connections and server
 * restarts. Distinct from Presence, which is who is connected right now; a
 * holder with no live connection at the table is away.
 *
 * A holder is a signed-in family member (by user id) or, on a server with
 * sign-in off, a browser (by its guest id). Only members are kept across
 * restarts, in `anycard.game_players`, written with the game's save.
 */

export type SeatHolder = {
  /** `user:<id>` or `guest:<id>`: the same person, whichever tab. */
  key: string;
  userId: string | null;
  /** What everyone at the table sees; never an e-mail address. */
  name: string;
};

export type HolderIdentity = {
  userId: string | null;
  userName?: string | null;
  guestId: string | null;
};

const holders = new Map<string, Map<string, SeatHolder>>(); // gameId -> seatId -> holder
const listeners = new Set<(gameId: string) => void>();

function holderKey(identity: HolderIdentity): string | null {
  if (identity.userId) return `user:${identity.userId}`;
  if (identity.guestId) return `guest:${identity.guestId}`;
  return null;
}

function holderFor(identity: HolderIdentity, key: string): SeatHolder {
  return {
    key,
    userId: identity.userId,
    name: identity.userId
      ? identity.userName?.trim() || "Family member"
      : `Guest ${identity.guestId!.slice(-4)}`,
  };
}

function changed(gameId: string): void {
  for (const listener of listeners) listener(gameId);
}

/** Told whenever a game's holders change, so they can be saved. */
export function onHoldersChanged(
  listener: (gameId: string) => void
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function holderOf(
  gameId: string,
  seatId: string
): SeatHolder | undefined {
  return holders.get(gameId)?.get(seatId);
}

export function holdersOf(
  gameId: string
): { seatId: string; holder: SeatHolder }[] {
  return [...(holders.get(gameId)?.entries() ?? [])].map(
    ([seatId, holder]) => ({ seatId, holder })
  );
}

/** The seat this person holds in a game, if any. */
export function seatHeldBy(
  gameId: string,
  identity: HolderIdentity
): string | undefined {
  const key = holderKey(identity);
  if (!key) return undefined;
  return holdersOf(gameId).find(({ holder }) => holder.key === key)?.seatId;
}

export type HoldOutcome =
  | {
      ok: true;
      /** The seat this person held before and gave up. */ moved?: string;
    }
  | { ok: false; reason: "no-identity" | "taken" };

/**
 * Gives a free seat to a person, or lets its holder back in. One person holds
 * one seat in a game: taking another gives the first up. A name that changed
 * (the family name was set after sitting down) is updated.
 */
export function hold(
  gameId: string,
  seatId: string,
  identity: HolderIdentity
): HoldOutcome {
  const key = holderKey(identity);
  if (!key) return { ok: false, reason: "no-identity" };
  const seats = holders.get(gameId) ?? new Map<string, SeatHolder>();
  const current = seats.get(seatId);
  if (current && current.key !== key) return { ok: false, reason: "taken" };
  const elsewhere = seatHeldBy(gameId, identity);
  const moved = elsewhere && elsewhere !== seatId ? elsewhere : undefined;
  const next = holderFor(identity, key);
  if (current && current.name === next.name) return { ok: true };
  if (moved) seats.delete(moved);
  seats.set(seatId, next);
  holders.set(gameId, seats);
  changed(gameId);
  return moved ? { ok: true, moved } : { ok: true };
}

/** Frees a seat, as when a bot takes it over. */
export function release(gameId: string, seatId: string): boolean {
  const removed = holders.get(gameId)?.delete(seatId) ?? false;
  if (removed) changed(gameId);
  return removed;
}

/** Puts back the members a saved game had; replaces what is in memory. */
export function restore(
  gameId: string,
  members: { seatId: string; userId: string; name: string }[]
): void {
  holders.set(
    gameId,
    new Map(
      members.map(({ seatId, userId, name }) => [
        seatId,
        { key: `user:${userId}`, userId, name },
      ])
    )
  );
}

/** The game left memory. */
export function forget(gameId: string): void {
  holders.delete(gameId);
}
