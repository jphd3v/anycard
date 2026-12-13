import type { GameView, PileView } from "../../../shared/schemas";

/** Piles the viewer can play a card to now. */
export function playTargets(view: GameView): Set<string> {
  return new Set(
    (view.legalIntents ?? []).flatMap((intent) =>
      intent.type === "move" ? [intent.toPileId] : []
    )
  );
}

/**
 * An empty place for laid-down cards or a tableau that the viewer cannot play
 * to now, or one the rules leave empty for the rest of the deal (a stock dealt
 * out). Like a real table, the table leaves it out until it matters, so a
 * game with many such places (melds by rank) stays readable.
 */
export function isIdleEmptyPlace(
  pile: PileView,
  targets: ReadonlySet<string>
): boolean {
  return (
    (pile.role === "laid" || pile.role === "tableau" || !!pile.unused) &&
    pile.cards.length === 0 &&
    !targets.has(pile.id)
  );
}
