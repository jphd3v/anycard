import type { ClientIntent, GameEvent } from "../../../shared/schemas.js";

/**
 * Whether `intent` sends a card straight back to the pile `seat`'s own move
 * took it from this turn, as taking back a card just laid on a meld. A bot
 * that may lay a card down and take it back can do so forever; nothing in
 * a long game's playouts tells it not to. The turn is the events since the
 * turn passed to `seat`.
 */
function undoesOwnMove(
  events: readonly GameEvent[],
  seat: string,
  intent: ClientIntent
): boolean {
  if (intent.type !== "move") return false;
  const cardIds =
    intent.cardIds ?? (intent.cardId === undefined ? [] : [intent.cardId]);
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.type === "set-current-player" && event.player !== seat) {
      return false;
    }
    if (
      event.type === "move-cards" &&
      event.fromPileId === intent.toPileId &&
      event.toPileId === intent.fromPileId &&
      event.cardIds.some((id) => cardIds.includes(id))
    ) {
      return true;
    }
  }
  return false;
}

/** `intents` but those undoing the seat's own move, unless that is all. */
export function withoutUndos<T>(
  items: readonly T[],
  events: readonly GameEvent[],
  seat: string,
  intentOf: (item: T) => ClientIntent
): T[] {
  const kept = items.filter(
    (item) => !undoesOwnMove(events, seat, intentOf(item))
  );
  return kept.length > 0 ? kept : [...items];
}
