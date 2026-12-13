import type { MiddleRoom } from "../hooks/useMiddleRoom";

type Box = { left: number; top: number; right: number; bottom: number };

/** Space kept between a panel and the cards above and below it. */
const PANEL_GAP = 8;

/**
 * Where a panel open over a grid table (the actions) goes: in the band
 * between the middle's cards and the first cards or seat below them, within
 * the middle's width, so it covers nothing. While the band is too short for
 * the panel (`panel` high, 0 before it is measured), the panel takes the
 * whole middle, as it did when nothing better fits.
 */
export function roomUnderMiddle(
  middle: Box,
  /** What the middle zones draw: their piles. */
  cards: readonly Box[],
  /** Cards and seats outside the middle zones. */
  others: readonly Box[],
  /** The table's bottom edge. */
  floor: number,
  panel: number
): MiddleRoom {
  const whole = {
    left: middle.left,
    top: middle.top,
    width: middle.right - middle.left,
    height: middle.bottom - middle.top,
  };
  const top = cards.length
    ? Math.max(...cards.map((card) => card.bottom))
    : middle.top;
  const below = others.filter(
    (box) =>
      box.top >= top - 1 && box.right > middle.left && box.left < middle.right
  );
  const bottom = Math.min(floor, ...below.map((box) => box.top));
  const height = bottom - top;
  return panel > 0 && height >= panel + 2 * PANEL_GAP
    ? { left: whole.left, top, width: whole.width, height }
    : whole;
}
