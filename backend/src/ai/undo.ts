import type { ClientIntent } from "../../../shared/schemas.js";
import { logWindow, type EventLog } from "../event-log.js";

/**
 * Whether `intent` sends a card straight back to the pile `seat`'s own move
 * took it from this turn, as taking back a card just laid on a meld. A bot
 * that may lay a card down and take it back can do so forever; nothing in
 * a long game's playouts tells it not to. The turn is the events since the
 * turn passed to `seat`.
 */
function undoesOwnMove(
  events: EventLog,
  seat: string,
  intent: ClientIntent
): boolean {
  if (intent.type !== "move") return false;
  const cardIds =
    intent.cardIds ?? (intent.cardId === undefined ? [] : [intent.cardId]);
  const { tail } = logWindow(events);
  for (let index = tail.length - 1; index >= 0; index -= 1) {
    const event = tail[index];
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

/**
 * `items` but those undoing the seat's own move. When every item undoes one,
 * those taking cards back into a pile the seat owns (`ownsPile`), if any: a
 * seat left only undoing moves, as after melding short of a requirement,
 * would otherwise lay cards down and take them back for ever, while taking
 * back unwinds the turn to where other moves are open again.
 */
export function withoutUndos<T>(
  items: readonly T[],
  events: EventLog,
  seat: string,
  intentOf: (item: T) => ClientIntent,
  ownsPile?: (pileId: string) => boolean
): T[] {
  const kept = items.filter(
    (item) => !undoesOwnMove(events, seat, intentOf(item))
  );
  if (kept.length > 0) return kept;
  const takingBack = ownsPile
    ? items.filter((item) => {
        const intent = intentOf(item);
        return (
          intent.type === "move" &&
          ownsPile(intent.toPileId) &&
          !ownsPile(intent.fromPileId)
        );
      })
    : [];
  return takingBack.length > 0 ? takingBack : [...items];
}
