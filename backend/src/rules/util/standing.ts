import type { Card, GameState } from "../../../../shared/schemas.js";

/**
 * A seat's lead in points as its standing for `evaluateForSeat`: 0.5 when
 * level, nearer 1 the further ahead, nearer 0 the further behind; a lead of
 * `scale` points reads about 0.88.
 */
export function standingFromLead(lead: number, scale: number): number {
  return 0.5 + 0.5 * Math.tanh(lead / scale);
}

/** The cards in `pileId` of the full state; none for a missing pile. */
export function cardsOf(state: GameState, pileId: string): Card[] {
  return (state.piles[pileId]?.cardIds ?? []).flatMap((id) => {
    const card = state.cards[id];
    return card ? [card] : [];
  });
}
