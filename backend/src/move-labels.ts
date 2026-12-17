import type {
  ClientIntent,
  GameState,
  LastAction,
} from "../../shared/schemas.js";
import { phrase, type Text } from "../../shared/phrase.js";
import { getSuitSymbol } from "./util/card-notation.js";
import { isPileVisibleToPlayer } from "./visibility.js";

export function findActionLabel(
  state: GameState,
  actionId: string
): Text | undefined {
  return state.actions?.cells?.find((cell) => cell.id === actionId)?.label;
}

/**
 * Short label for a move as `viewerId` may see it: hidden-to-hidden moves read
 * as "Draw a card" / "Move a card" so the label never reveals a hidden card.
 * Without a viewer the label is unredacted.
 */
export function findMoveLabel(
  state: GameState,
  intent: ClientIntent,
  viewerId?: string
): Text {
  if (intent.type !== "move") return phrase("Move a card");
  const cardIds =
    intent.cardIds ?? (intent.cardId !== undefined ? [intent.cardId] : []);
  if (cardIds.length === 0) return phrase("Move a card");
  if (cardIds.length > 1)
    return phrase("Move {n} cards", { n: cardIds.length });

  const card = state.cards[cardIds[0]];
  if (!card) return phrase("Move a card");

  if (viewerId) {
    const fromPile = state.piles[intent.fromPileId];
    // Where the card lies now, not where the intent sent it: the rules may
    // have moved it elsewhere, such as into another seat's hand.
    const toPile = Object.values(state.piles).find((pile) =>
      pile.cardIds.includes(card.id)
    );
    const visibleBefore = fromPile
      ? isPileVisibleToPlayer(fromPile, viewerId)
      : false;
    const visibleAfter = toPile
      ? isPileVisibleToPlayer(toPile, viewerId)
      : false;

    if (!visibleBefore && !visibleAfter) {
      if (intent.toPileId.includes("hand") || intent.fromPileId === "deck") {
        return phrase("Draw a card");
      }
      return phrase("Move a card");
    }
  }

  return card.label || `${card.rank}${getSuitSymbol(card.suit)}`;
}

/**
 * What everyone is told about an accepted intent: who did what, labelled from
 * the pre-move state, with the engine card ids of a move.
 */
export function describeLastAction(
  state: GameState,
  intent: ClientIntent,
  engineIntent: ClientIntent,
  id: string
): LastAction {
  return {
    id,
    playerId: intent.playerId,
    action: intent.type === "action" ? intent.action : "move",
    label:
      intent.type === "action"
        ? findActionLabel(state, intent.action)
        : findMoveLabel(state, engineIntent),
    ...(intent.type === "action" &&
    state.actions?.cells?.find((cell) => cell.id === intent.action)?.quiet
      ? { quiet: true }
      : {}),
    ...(engineIntent.type === "move"
      ? {
          cardId: engineIntent.cardId,
          fromPileId: engineIntent.fromPileId,
          toPileId: engineIntent.toPileId,
        }
      : {}),
  };
}
