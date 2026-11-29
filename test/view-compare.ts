import type { GameState, GameView } from "../shared/schemas.js";
import { getViewSalt } from "../backend/src/state.js";
import { toViewCardId } from "../backend/src/view-ids.js";

// Facts about the online table, not about the game played at it.
const ONLINE_FACTS = new Set([
  "ownerLabel",
  "presence",
  "isHost",
  "persistenceMetadata",
]);

/**
 * A seat's view in a form two games of the same table can be compared in:
 * card ids as engine ids (each game has its own view salt), the game id
 * replaced, and online facts removed.
 */
export function comparableView(
  view: GameView,
  game: GameState,
  seat: string
): unknown {
  const salt = getViewSalt(game.gameId);
  const engineIds = new Map<number, number>();
  for (const key of Object.keys(game.cards)) {
    const id = Number(key);
    engineIds.set(toViewCardId(id, salt, seat), id);
  }
  const walk = (value: unknown): unknown => {
    if (typeof value === "number") {
      const engineId = engineIds.get(value);
      return engineId === undefined ? value : `card#${engineId}`;
    }
    if (typeof value === "string")
      return value === game.gameId ? "GAME" : value;
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => !ONLINE_FACTS.has(key))
          .map(([key, inner]) => [key, walk(inner)])
      );
    }
    return value;
  };
  return walk(view);
}
