import type {
  CardView,
  GameLayout,
  LayoutPileStyle,
  PileLayout,
  PileView,
} from "../../../shared/schemas";
import { choosePileSorter, sortCardsForDisplay } from "../utils/pileSort";
import { pileName, type PileNaming } from "./pileName";

/**
 * How a pile is drawn for this viewer, decided once from the view pile, the
 * table layout's pile style and the viewer's sort choices. The board, the
 * card sizing, the view presenter and the transitions all read it, so they
 * agree on a pile's fan direction, whether it is a hand and its card order.
 */

export type ResolvedPile = Omit<PileView, "label" | "layout" | "cards"> & {
  /** What the pile is called (`pileName`). */
  label: string;
  /** Rules may set a pile's layout during play; that beats the layout file. */
  layout: PileLayout;
  /** Only the layout file says a pile is a hand. */
  isHand: boolean;
  isOpponentHand: boolean;
  cards: CardView[];
  /** The sort option in effect, when the pile offers any. */
  sortId?: string;
  allowViewerSort: boolean;
  /** Reordering is allowed (layout file first, then rules) and possible. */
  allowReorder: boolean;
  style?: LayoutPileStyle;
};

const PILE_LAYOUTS: readonly PileLayout[] = [
  "horizontal",
  "vertical",
  "complete",
  "spread",
];

const asPileLayout = (value?: string): PileLayout | undefined =>
  PILE_LAYOUTS.find((layout) => layout === value);

export function pileLayoutOf(
  pile: Pick<PileView, "layout"> | undefined,
  style: LayoutPileStyle | undefined
): PileLayout {
  return (
    asPileLayout(pile?.layout) ?? asPileLayout(style?.layout) ?? "complete"
  );
}

export function isHandPile(layout: GameLayout | null, pileId: string): boolean {
  return layout?.pileStyles?.[pileId]?.isHand === true;
}

/** The viewer's sort choice if the pile still offers it, else the default. */
export function sortIdFor(
  style: LayoutPileStyle | undefined,
  selection: string | undefined
): string | undefined {
  const optionIds = style?.sort?.options?.map((option) => option.id) ?? [];
  if (optionIds.length === 0) return undefined;
  if (selection && optionIds.includes(selection)) return selection;
  const fallback = style?.sort?.default;
  return fallback && optionIds.includes(fallback) ? fallback : optionIds[0];
}

export function resolvePile(
  pile: PileView,
  layout: GameLayout | null,
  selections: Record<string, string>,
  viewerSeatId: string | null,
  seats: PileNaming["seats"],
  /** What the caller draws the pile as, when not as the rules and layout say. */
  overrides?: { layout?: PileLayout }
): ResolvedPile {
  const style = layout?.pileStyles?.[pile.id];
  const pileLayout = overrides?.layout ?? pileLayoutOf(pile, style);
  const sort = style?.sort;
  const isHand = isHandPile(layout, pile.id);
  const allowViewerSort =
    isHand &&
    pile.ownerId === viewerSeatId &&
    (sort?.allowViewerToggle ?? true);
  const { sorter, resolvedId } = choosePileSorter(
    sort,
    sortIdFor(style, allowViewerSort ? selections[pile.id] : undefined)
  );
  const cards = sortCardsForDisplay(pile.cards, sorter, pileLayout);
  return {
    ...pile,
    label: pileName(pile, { layout, seats, viewerSeatId }),
    layout: pileLayout,
    isHand,
    isOpponentHand:
      isHand &&
      typeof pile.ownerId === "string" &&
      pile.ownerId !== viewerSeatId,
    cards,
    sortId: sort ? resolvedId : undefined,
    allowViewerSort,
    allowReorder:
      (style?.allowReorder ?? pile.allowReorder ?? false) && cards.length >= 2,
    style,
  };
}
