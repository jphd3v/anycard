import type { GameLayout, LayoutZone } from "../../../shared/schemas";

/** The table edge a seat sits at, seen from the viewer at the bottom. */
export type SeatEdge = "top" | "left" | "right";

/** A zone's centre, with the table's centre at 0,0 and its edges at ±0.5. */
function centreOf(zone: LayoutZone, layout: GameLayout) {
  const { row, col, rowspan = 1, colspan = 1 } = zone.cell;
  return {
    x: (col + colspan / 2) / layout.cols - 0.5,
    y: (row + rowspan / 2) / layout.rows - 0.5,
  };
}

/**
 * Each seat's edge from where the layout puts its zone, turned a quarter at a
 * time so the viewer's zone is at the bottom, as the grid layout is turned on
 * larger screens. Seats the layout does not place, and all seats when the
 * layout puts every seat in one row, sit at the top.
 */
export function seatEdges(
  seatIds: readonly string[],
  viewerSeatId: string,
  /** The piles a seat owns, its hand first: the first one in a zone places it. */
  ownedPiles: (seatId: string) => readonly string[],
  layout: GameLayout | null | undefined
): Map<string, SeatEdge> {
  const edges = new Map<string, SeatEdge>();
  if (!layout?.zones.length) return edges;
  const zoneOf = (seatId: string) => {
    for (const id of ownedPiles(seatId)) {
      const zone = layout.zones.find((z) => z.piles.includes(id));
      if (zone) return zone;
    }
    return undefined;
  };
  const zones = new Map(
    seatIds.flatMap((seatId) => {
      const zone = zoneOf(seatId);
      return zone ? [[seatId, zone] as const] : [];
    })
  );
  const viewerZone = zones.get(viewerSeatId);
  const rows = new Set([...zones.values()].map((zone) => zone.cell.row));
  if (!viewerZone || rows.size < 2) return edges;

  const viewer = centreOf(viewerZone, layout);
  const quarter = Math.PI / 2;
  const turn = Math.round(Math.atan2(viewer.x, viewer.y) / quarter) * quarter;
  const cos = Math.round(Math.cos(turn));
  const sin = Math.round(Math.sin(turn));
  for (const [seatId, zone] of zones) {
    if (seatId === viewerSeatId) continue;
    const { x, y } = centreOf(zone, layout);
    const turnedX = x * cos - y * sin;
    const turnedY = x * sin + y * cos;
    edges.set(
      seatId,
      Math.abs(turnedX) > Math.abs(turnedY)
        ? turnedX < 0
          ? "left"
          : "right"
        : "top"
    );
  }
  return edges;
}
