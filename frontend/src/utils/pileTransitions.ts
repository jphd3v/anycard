import type { GameLayout, GameView } from "../../../shared/schemas";
import { isHandPile, pileLayoutOf, resolvePile } from "../table/resolvePile";

/** Fanned hands and sortable fans reflow visibly; stacks don't. */
export function shouldAnimatePileReflow(
  pileId: string,
  view: GameView,
  layout: GameLayout | null
): boolean {
  const style = layout?.pileStyles?.[pileId];
  const pileLayout = pileLayoutOf(
    view.piles.find((pile) => pile.id === pileId),
    style
  );
  if (pileLayout === "spread") return true;
  if (pileLayout === "horizontal" || pileLayout === "vertical") {
    return isHandPile(layout, pileId) || !!style?.sort;
  }
  return false;
}

export function didPileOrderChange(
  pileId: string,
  prevView: GameView,
  nextView: GameView
): boolean {
  const prevPile = prevView.piles.find((pile) => pile.id === pileId);
  const nextPile = nextView.piles.find((pile) => pile.id === pileId);
  if (!prevPile || !nextPile) {
    return false;
  }
  if (prevPile.cards.length !== nextPile.cards.length) {
    return true;
  }
  for (let i = 0; i < prevPile.cards.length; i += 1) {
    if (prevPile.cards[i]?.id !== nextPile.cards[i]?.id) {
      return true;
    }
  }
  return false;
}

export function sortViewPiles(
  view: GameView,
  layout: GameLayout | null,
  selections: Record<string, string>,
  viewerSeatId: string | null
): GameView {
  if (!layout?.pileStyles) return view;
  return {
    ...view,
    piles: view.piles.map((pile) =>
      layout.pileStyles?.[pile.id]?.sort
        ? {
            ...pile,
            cards: resolvePile(
              pile,
              layout,
              selections,
              viewerSeatId,
              view.seats
            ).cards,
          }
        : pile
    ),
  };
}
