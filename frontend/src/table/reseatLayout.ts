import type { GameLayout, PileView } from "../../../shared/schemas";

/** What reseating reads from the view: the seats' order and who owns which pile. */
export type Seating = {
  seatOrder: readonly string[];
  piles: readonly Pick<PileView, "id" | "ownerId" | "role">[];
};

/** Move piles between seat zones before rotating the table for the viewer. */
export function reseatLayout(layout: GameLayout, view: Seating): GameLayout {
  const order = view.seatOrder;
  if (order.length < 2) return layout;

  // Match each seat's hand first, then its other piles in ownership order.
  const places: { seat: string; piles: string[]; bearing: number }[] = [];
  const zones = new Set<string>();
  for (const seat of order) {
    const owned = view.piles.filter((pile) => pile.ownerId === seat);
    const piles = [
      ...owned.filter((pile) => pile.role === "hand"),
      ...owned.filter((pile) => pile.role !== "hand"),
    ].map((pile) => pile.id);
    const zone = piles
      .map((id) => layout.zones.find((z) => z.piles.includes(id)))
      .find((z) => z !== undefined);
    if (!zone || zones.has(zone.id)) return layout;
    zones.add(zone.id);

    // Clockwise on screen, where rows grow downwards.
    const { row, col, rowspan = 1, colspan = 1 } = zone.cell;
    const bearing = Math.atan2(
      col + colspan / 2 - layout.cols / 2,
      layout.rows / 2 - (row + rowspan / 2)
    );
    places.push({ seat, piles, bearing });
  }
  if (places.some((place) => place.piles.length !== places[0].piles.length)) {
    return layout;
  }

  const clockwise = [...places].sort((a, b) => a.bearing - b.bearing);
  const start = clockwise.indexOf(places[0]);
  const rename = new Map<string, string>();
  const seatRename = new Map<string, string>();
  for (const [i, to] of places.entries()) {
    const from = clockwise[(start + i) % clockwise.length];
    if (from === to) continue;
    from.piles.forEach((id, k) => rename.set(id, to.piles[k]));
    seatRename.set(from.seat, to.seat);
  }
  if (!rename.size) return layout;

  const pile = (id: string) => rename.get(id) ?? id;
  const renameKeys = <T>(record: Record<string, T> | undefined) =>
    record &&
    Object.fromEntries(Object.entries(record).map(([id, v]) => [pile(id), v]));

  return {
    ...layout,
    zones: layout.zones.map((zone) => ({
      ...zone,
      piles: zone.piles.map(pile),
      ...(zone.pileGrid ? { pileGrid: renameKeys(zone.pileGrid) } : {}),
      ...(zone.handForPlayerId
        ? {
            handForPlayerId:
              seatRename.get(zone.handForPlayerId) ?? zone.handForPlayerId,
          }
        : {}),
    })),
    ...(layout.pileStyles
      ? {
          pileStyles: Object.fromEntries(
            Object.entries(layout.pileStyles).map(([id, style]) => [
              pile(id),
              style.over ? { ...style, over: pile(style.over) } : style,
            ])
          ),
        }
      : {}),
  };
}
