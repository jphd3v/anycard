// backend/src/rules/util/turn-order.ts

/**
 * Turn order for a card game is the seats' physical clockwise arrangement,
 * which is not necessarily the order seat ids happen to appear in
 * `state.players`. Ristiseiska's own layout file
 * (rules/ristiseiska/ristiseiska.layout-landscape.json) seats P1/P2/P3
 * clockwise as P1, P3, P2 — the same non-alphabetical arrangement shithead
 * has. Rotating through `state.players` array order directly silently
 * assumes array order == clockwise order; when the two diverge, turns skip
 * seats in the wrong direction (see the shithead fix, commit b5e7376).
 *
 * Each game declares its own canonical clockwise seat order (a fixed
 * constant, since seating is part of a game's physical layout, not runtime
 * state) and calls these helpers instead of indexing `state.players`
 * directly.
 */

/**
 * Filters `canonicalOrder` down to the seat ids actually present in
 * `activePlayers`, preserving clockwise order. Falls back to
 * `activePlayers` unchanged if the canonical order doesn't cover every
 * active player (e.g. a player id it doesn't recognize) — same fallback
 * shithead's `getClockwiseSeatOrder` used before this extraction.
 */
export function activeSeatOrder(
  canonicalOrder: readonly string[],
  activePlayers: string[]
): string[] {
  const filtered = canonicalOrder.filter((id) => activePlayers.includes(id));
  return filtered.length === activePlayers.length
    ? filtered
    : [...activePlayers];
}

/** The next seat after `current` in `seatOrder`, wrapping around. */
export function nextInSeatOrder(seatOrder: string[], current: string): string {
  if (seatOrder.length === 0) return current;
  const idx = seatOrder.indexOf(current);
  if (idx === -1) return seatOrder[0];
  return seatOrder[(idx + 1) % seatOrder.length];
}

/**
 * `seatOrder` rotated to start right after `playerId` (e.g. the deal/setup
 * order starting with the seat left of the dealer). If `playerId` isn't in
 * `seatOrder`, returns it unrotated.
 */
export function seatOrderStartingAfter(
  seatOrder: string[],
  playerId: string
): string[] {
  const idx = seatOrder.indexOf(playerId);
  if (idx === -1) return [...seatOrder];
  return [...seatOrder.slice(idx + 1), ...seatOrder.slice(0, idx + 1)];
}
