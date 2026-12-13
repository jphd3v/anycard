import type { GridCell, PileLayout } from "../../../shared/schemas";
import type { RoleArrangement } from "./roleArrangement";

/**
 * How the small table lays out its piles, decided from the arrangement and
 * the table's shape alone, so the component only draws it: where the middle's
 * piles go, whether a seat's piles keep the layout's grid, and which piles
 * are kept out of sight at a seat.
 */

/** A pile in the middle of the table, as the plan needs it. */
export type MiddleItem = {
  id: string;
  count: number;
  layout: PileLayout;
  /** Cards a row keeps room for, so it does not shift; null for none. */
  reserved: number | null;
};

export type GridPlace = (pileId: string) => GridCell | undefined;

export type MiddlePlan = {
  /**
   * A capture or trump place at the left of the cards in play, so it does
   * not move as cards come; empty when the middle has none.
   */
  sideStacks: MiddleItem[];
  /** The side stacks standing as a column beside the row (upright only). */
  asideStacks: MiddleItem[];
  rows: MiddleItem[][];
  /** The piles in the order they are drawn. */
  order: MiddleItem[];
  /** Where each row after the first starts in `order`. */
  rowStarts: Set<number>;
  /** The rows are the grid's: the cards shrink rather than wrap one. */
  keepRows: boolean;
};

const isFanned = (pile: MiddleItem) =>
  pile.layout === "horizontal" || pile.layout === "vertical";

/**
 * The middle's rows. Upright, the middle keeps rows, so it does not rearrange
 * itself as piles grow: the rows of the layout's grid when it sets them in
 * one, else the stacks (stock, crib, a card turned up) above the fanned
 * piles, which grow as cards come. A capture or trump place stands at the
 * left of the cards in play: upright in a column, with the cards in play
 * centred on the whole row; on a table wider than tall as the row's first
 * item, the cards centred in what is left. Two such places there stand one
 * each side of the cards, which keeps them centred in half the width.
 */
export function planMiddle(
  piles: MiddleItem[],
  upright: boolean,
  gridPlace: GridPlace
): MiddlePlan {
  const inPlay = (pile: MiddleItem) =>
    isFanned(pile) || pile.layout === "spread";
  const stacks = piles.filter((pile) => !inPlay(pile));
  const sideStacks =
    stacks.length > 0 && stacks.length <= 2 && piles.filter(inPlay).length === 1
      ? stacks
      : [];
  // Piles the layout's grid sets in several rows keep those rows instead.
  const places = piles.map((pile) => gridPlace(pile.id));
  const placed = piles.length > 1 && places.every(Boolean);
  const inGridRows =
    placed && new Set(places.map((place) => place!.row)).size > 1;
  const asideStacks = upright && !inGridRows ? sideStacks : [];
  const besideFirst = (first: MiddleItem[]) => [
    ...first,
    ...piles.filter((pile) => !first.includes(pile)),
  ];

  const rows = ((): MiddleItem[][] => {
    if (!upright && sideStacks.length === 2) {
      const [before, after] = sideStacks;
      return [[before, ...piles.filter(inPlay), after]];
    }
    if (!upright)
      return [sideStacks.length > 0 ? besideFirst(sideStacks) : piles];
    if (asideStacks.length > 0) return [besideFirst(asideStacks)];
    if (placed) {
      const byRow = new Map<number, { pile: MiddleItem; col: number }[]>();
      piles.forEach((pile, i) => {
        const { row, col } = places[i]!;
        byRow.set(row, [...(byRow.get(row) ?? []), { pile, col }]);
      });
      return [...byRow.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, row]) => row.sort((a, b) => a.col - b.col).map((p) => p.pile));
    }
    const fans = piles.filter(isFanned);
    const unfanned = piles.filter((pile) => !isFanned(pile));
    return unfanned.length > 0 && fans.length > 0 ? [unfanned, fans] : [piles];
  })();

  const rowStarts = new Set<number>();
  let start = 0;
  for (const row of rows) {
    if (start > 0) rowStarts.add(start);
    start += row.length;
  }
  return {
    sideStacks,
    asideStacks,
    rows,
    order: rows.flat(),
    rowStarts,
    keepRows: upright && placed && asideStacks.length === 0,
  };
}

/**
 * Whether a seat's piles keep the layout's grid: upright, when the grid
 * places every one of them in more than one row and column, as Golf's four
 * cards two by two beside the drawn card. Otherwise, and on a phone on its
 * side, where the rows would take the middle's height, they wrap in a row.
 */
export function inSeatGrid(
  ids: readonly string[],
  upright: boolean,
  gridPlace: GridPlace
): boolean {
  if (!upright || ids.length < 2) return false;
  const places = ids.map((id) => gridPlace(id));
  if (!places.every(Boolean)) return false;
  return (
    new Set(places.map((place) => place!.row)).size > 1 &&
    new Set(places.map((place) => place!.col)).size > 1
  );
}

/**
 * The piles kept out of sight at a seat: every seat's won cards and the
 * other seats' hidden hands. Their cards travel to the seat rather than to
 * the header, and those staying in them are not animated, since an animated
 * card escapes the clipping. `offLayout` are those the layout leaves off the
 * table altogether.
 */
export function outOfSightPiles(
  arrangement: RoleArrangement,
  onTable: ReadonlySet<string>
): { outOfSight: string[]; offLayout: string[] } {
  const outOfSight = [arrangement.mine, ...arrangement.others].flatMap(
    (seat) => [
      ...(seat?.wonPileIds ?? []),
      ...(seat &&
      seat !== arrangement.mine &&
      !seat.handFaceUp &&
      seat.handPileId
        ? [seat.handPileId]
        : []),
    ]
  );
  return {
    outOfSight,
    offLayout: outOfSight.filter((id) => !onTable.has(id)),
  };
}
