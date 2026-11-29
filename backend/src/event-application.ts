import type {
  GameEvent,
  GameState,
  MoveCardsEvent,
} from "../../shared/schemas.js";
import { outcomeOfWinnerName } from "../../shared/outcome.js";

/** Throws if a card is missing from every pile, in several, or unknown. */
function assertInvariants(state: GameState): void {
  const seenCards = new Map<number, string>();
  for (const [pileId, pile] of Object.entries(state.piles)) {
    for (const cardId of pile.cardIds) {
      const previousPile = seenCards.get(cardId);
      if (previousPile !== undefined) {
        throw new Error(
          `Invariant violation: Card ${cardId} appears in both pile "${previousPile}" and pile "${pileId}"`
        );
      }
      if (!(cardId in state.cards)) {
        throw new Error(
          `Invariant violation: Card ${cardId} in pile "${pileId}" not found in state.cards`
        );
      }
      seenCards.set(cardId, pileId);
    }
  }

  const missingCards = Object.keys(state.cards)
    .map(Number)
    .filter((id) => !seenCards.has(id));
  if (missingCards.length > 0) {
    throw new Error(
      `Invariant violation: Cards missing from piles: ${missingCards.join(", ")}`
    );
  }
}

export function foldEvents(initial: GameState, events: GameEvent[]): GameState {
  return events.reduce<GameState>((state, event) => applyEvent(state, event), {
    ...initial,
    cards: { ...initial.cards },
    piles: { ...initial.piles },
    players: [...initial.players],
    scoreboards: initial.scoreboards ? [...initial.scoreboards] : [],
  });
}

export function applyEvent(state: GameState, event: GameEvent): GameState {
  let nextState: GameState;

  switch (event.type) {
    case "move-cards":
      nextState = applyMoveCards(state, event);
      break;
    case "set-pile-visibility": {
      const pile = state.piles[event.pileId];
      if (!pile) {
        nextState = state;
        break;
      }
      nextState = {
        ...state,
        piles: {
          ...state.piles,
          [event.pileId]: { ...pile, visibility: event.visibility },
        },
      };
      break;
    }
    case "set-card-visuals":
      nextState = {
        ...state,
        cardVisuals: event.visuals,
      };
      break;
    case "set-pile-properties":
      nextState = {
        ...state,
        pileProperties: event.properties,
      };
      break;
    case "set-current-player":
      nextState = {
        ...state,
        currentPlayer: event.player,
      };
      break;
    case "set-winner":
      nextState = {
        ...state,
        winner: event.winner,
        outcome: event.outcome ?? outcomeOfWinnerName(event.winner),
        currentPlayer: null,
      };
      break;
    case "set-rules-state":
      nextState = {
        ...state,
        rulesState: event.rulesState,
      };
      break;
    case "set-scoreboards":
      nextState = {
        ...state,
        scoreboards: event.scoreboards,
      };
      break;
    case "set-actions":
      nextState = {
        ...state,
        actions: event.actions,
      };
      break;
    case "announce":
      nextState = state;
      break;
    default:
      nextState = state;
  }

  assertInvariants(nextState);
  return nextState;
}

function applyMoveCards(state: GameState, event: MoveCardsEvent): GameState {
  const { fromPileId, toPileId, cardIds, playerId } = event;
  const targetIndex = (event as MoveCardsEvent & { targetIndex?: number })
    .targetIndex;
  const fromPile = state.piles[fromPileId];
  const toPile = state.piles[toPileId];

  if (!fromPile || !toPile) {
    return state;
  }

  // Engine (playerId === null) events may be stale when the player's own move
  // already moved those cards; they are applied to whatever is still there.
  const missingCards = cardIds.filter(
    (cardId) => !fromPile.cardIds.includes(cardId)
  );
  if (missingCards.length > 0 && playerId !== null) {
    throw new Error(
      `Invariant violation: Attempted to move cards [${missingCards.join(", ")}] ` +
        `from pile "${fromPileId}" but they are not in that pile`
    );
  }

  // Treat the requested card ids as a set: they define which cards to move,
  // while the source pile defines the canonical ordering.
  const requestedIds = new Set(cardIds);

  // Move cards in the exact order they appear in the source pile.
  const movingCardIds = fromPile.cardIds.filter((cardId) =>
    requestedIds.has(cardId)
  );

  // Nothing to move → no-op
  if (movingCardIds.length === 0) {
    return state;
  }

  // Remove moved cards from source, preserving order for remaining cards.
  const fromCardIds = fromPile.cardIds.filter(
    (cardId) => !requestedIds.has(cardId)
  );

  // Build destination card list
  let toCardIds: number[];

  if (
    fromPileId === toPileId &&
    typeof targetIndex === "number" &&
    targetIndex >= 0
  ) {
    // Reordering within the same pile: insert at targetIndex
    toCardIds = [...fromCardIds];
    const clampedIndex = Math.min(targetIndex, toCardIds.length);
    toCardIds.splice(clampedIndex, 0, ...movingCardIds);
  } else {
    // Standard move: append to end of destination pile
    const baseCardIds = fromPileId === toPileId ? fromCardIds : toPile.cardIds;
    toCardIds = [...baseCardIds, ...movingCardIds];
  }

  return {
    ...state,
    piles: {
      ...state.piles,
      [fromPileId]: { ...fromPile, cardIds: fromCardIds },
      [toPileId]: { ...toPile, cardIds: toCardIds },
    },
  };
}
