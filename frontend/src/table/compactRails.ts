import type { GameLayout, LayoutZone, PileView } from "../../../shared/schemas";
import { isHandPile, pileLayoutOf } from "./resolvePile";

/**
 * The grid's track sizes on the phone's compact table: an opponent's hand
 * folded into a summary shrinks its column (a hand fanned down) or row (a
 * hand fanned across) to a rail, and the row of the viewer's own hand gets a
 * larger share. Decided from the layout and the piles alone, so the board
 * only draws it.
 */

const RAIL_COLUMN_WEIGHT = 0.35;
const RAIL_COLUMN_MIN = "2.2rem";
const RAIL_ROW_WEIGHT = 0.2;
const RAIL_ROW_MIN = "1.5rem";
const OWN_HAND_ROW_WEIGHT = 1.2;

export type GridTracks = {
  columnWeights: number[];
  rowWeights: number[];
  gridTemplateColumns: string;
  gridTemplateRows: string;
};

/** The zone holding the viewer's own hand, if the layout shows one. */
export function ownHandZone(
  layout: GameLayout | null,
  piles: readonly PileView[],
  seatId: string | null
): LayoutZone | undefined {
  return layout?.zones.find((zone) =>
    zone.piles.some(
      (id) =>
        isHandPile(layout, id) &&
        piles.find((pile) => pile.id === id)?.ownerId === seatId
    )
  );
}

/**
 * The tracks of a layout's grid. `compactPileIds` are the opponent hands
 * shown folded; a zone makes a rail only when it holds just that pile in a
 * single track.
 */
export function planGridTracks(input: {
  layout: GameLayout;
  piles: readonly PileView[];
  compactPileIds: ReadonlySet<string>;
  ownHand: LayoutZone | undefined;
}): GridTracks {
  const { layout, piles, compactPileIds, ownHand } = input;

  const railsOf = (fan: "vertical" | "horizontal") => {
    const tracks = new Set<number>();
    for (const zone of layout.zones) {
      const span = fan === "vertical" ? zone.cell.colspan : zone.cell.rowspan;
      if ((span ?? 1) !== 1) continue;
      if (zone.piles.length !== 1) continue;
      const pileId = zone.piles[0];
      if (!compactPileIds.has(pileId)) continue;
      const pileFan = pileLayoutOf(
        piles.find((pile) => pile.id === pileId),
        layout.pileStyles?.[pileId]
      );
      if (pileFan !== fan) continue;
      tracks.add(fan === "vertical" ? zone.cell.col : zone.cell.row);
    }
    return tracks;
  };
  const railColumns = railsOf("vertical");
  const railRows = railsOf("horizontal");

  const columnWeights = Array.from({ length: layout.cols }, () => 1);
  for (const col of railColumns) {
    if (col >= 0 && col < columnWeights.length) {
      columnWeights[col] = RAIL_COLUMN_WEIGHT;
    }
  }

  const rowWeights = Array.from({ length: layout.rows }, () => 1);
  for (const row of railRows) {
    if (row >= 0 && row < rowWeights.length) rowWeights[row] = RAIL_ROW_WEIGHT;
  }
  if (ownHand && (ownHand.cell.rowspan ?? 1) === 1 && layout.rows > 1) {
    rowWeights[ownHand.cell.row] = OWN_HAND_ROW_WEIGHT;
  }

  const template = (
    weights: number[],
    rails: ReadonlySet<number>,
    railMin: string
  ) =>
    weights
      .map((weight, index) =>
        rails.has(index)
          ? `minmax(${railMin}, ${weight}fr)`
          : `minmax(0, ${weight}fr)`
      )
      .join(" ");

  return {
    columnWeights,
    rowWeights,
    gridTemplateColumns: template(columnWeights, railColumns, RAIL_COLUMN_MIN),
    gridTemplateRows: template(rowWeights, railRows, RAIL_ROW_MIN),
  };
}
