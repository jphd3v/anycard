/**
 * Row heights for a layout's grid, sized by what the zones in each row hold
 * rather than shared out evenly: a row of one hand needs one card and its
 * labels, a zone of melds as many rows as its piles wrap onto at that size.
 * The largest card that lets every zone have at least its `least` wins; the
 * height left over goes first to zones short of their `full` need (crowded
 * zones, which otherwise take smaller cards of their own), then to the
 * zones that `grow` (whose cards take the room they are given), then evenly
 * to every row.
 */

export type ZoneDemand = {
  row: number;
  rowspan: number;
  /** Height the zone needs for cards this tall: at the least, and in full. */
  need: (cardHeight: number) => { least: number; full: number };
  grow?: boolean;
};

const STEP = 2;

/** The smallest heights of the rows that give every zone `needOf` it. */
function rowsFor(
  rows: number,
  gap: number,
  demands: readonly ZoneDemand[],
  needOf: (demand: ZoneDemand) => number
): number[] {
  const heights = Array.from({ length: rows }, () => 0);
  // Zones of one row first, so a zone across several only adds what the
  // rows it spans still lack.
  const ordered = [...demands].sort((a, b) => a.rowspan - b.rowspan);
  for (const demand of ordered) {
    const need = needOf(demand);
    const spanned = heights.slice(demand.row, demand.row + demand.rowspan);
    const have =
      spanned.reduce((sum, h) => sum + h, 0) + gap * (spanned.length - 1);
    if (need <= have) continue;
    const each = (need - have) / spanned.length;
    for (let r = demand.row; r < demand.row + spanned.length; r++) {
      heights[r] += each;
    }
  }
  return heights;
}

export function fitGridRows({
  rows,
  gap,
  height,
  demands,
  largest,
  smallest,
}: {
  rows: number;
  gap: number;
  /** The board's height. */
  height: number;
  demands: readonly ZoneDemand[];
  largest: number;
  smallest: number;
}): { cardHeight: number; rowHeights: number[] } | null {
  const room = height - gap * (rows - 1);
  if (rows < 1 || room <= 0 || demands.length === 0) return null;
  const total = (heights: number[]) => heights.reduce((sum, h) => sum + h, 0);
  for (let h = largest; h >= smallest; h -= STEP) {
    const needs = new Map(demands.map((d) => [d, d.need(h)]));
    const least = rowsFor(rows, gap, demands, (d) => needs.get(d)!.least);
    if (total(least) > room) continue;
    const full = rowsFor(rows, gap, demands, (d) => needs.get(d)!.full);
    const short = full.map((f, r) => Math.max(0, f - least[r]));
    const spare = room - total(least);
    const toShort = Math.min(1, spare / Math.max(total(short), 1e-9));
    const rowHeights = least.map((l, r) => l + short[r] * toShort);
    const growing = new Set(
      demands
        .filter((d) => d.grow)
        .flatMap((d) => Array.from({ length: d.rowspan }, (_, i) => d.row + i))
    );
    const share = growing.size ? growing : new Set(rowHeights.keys());
    const each = (room - total(rowHeights)) / share.size;
    return {
      cardHeight: h,
      rowHeights: rowHeights.map((r, i) => (share.has(i) ? r + each : r)),
    };
  }
  return null;
}
