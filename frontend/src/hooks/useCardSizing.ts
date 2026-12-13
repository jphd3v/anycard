import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameLayout, GameView, LayoutZone } from "../../../shared/schemas";
import { isHandPile, pileLayoutOf } from "../table/resolvePile";

type CardVars = {
  cardHeightPx: number;
  cardWidthPx: number;
  fanRatio: number;
};

const DEFAULT_CARD_VARS: CardVars = {
  cardHeightPx: 170,
  cardWidthPx: 170 * (5 / 7),
  fanRatio: 0.25,
};

const MIN_TOUCH_HEIGHT = 64; // keep a comfortable hit target on touch
const MIN_FAN_RATIO_TOUCH = 0.3; // do not collapse fanning too far on touch

const PILE_CHROME_Y = { coarse: 88, fine: 80 }; // label + counters + breathing room
const OWN_HAND_MAX_SCALE = 1.25; // the viewer's hand over the table's cards
const HARD_MIN_HEIGHT = 32; // absolute floor to avoid complete collapse
/** Width a pile takes beyond its cards (a stack's edge, its count). */
const ROW_PILE_SLACK_X = 12;
/** A smaller card size for one zone too crowded to share the table's. */
export type ZoneCardSize = { height: number; fan: number };
const EMPTY_ZONE_SIZES: Record<string, ZoneCardSize> = {};
const EMPTY_COMPACT_PILES = new Set<string>();

// Determine if a pile layout is horizontal or vertical; others don't fan.
const layoutOrientation = (
  pileId: string,
  layout: GameLayout,
  view: GameView
) => {
  const pileLayout = pileLayoutOf(
    view.piles.find((pile) => pile.id === pileId),
    layout.pileStyles?.[pileId]
  );
  if (pileLayout === "horizontal") return "horizontal";
  if (pileLayout === "vertical") return "vertical";
  return "other";
};

export function useCardSizing(
  layout: GameLayout | null,
  view: GameView | null,
  cardAspectRatio: number,
  compactPileIds?: ReadonlySet<string>,
  columnWeights?: number[],
  rowWeights?: number[],
  /** The zone holding the viewer's own hand, which gets its own card size. */
  ownHandZoneId?: string
) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [styleVars, setStyleVars] = useState<Record<string, string>>({});
  const [zoneSizes, setZoneSizes] =
    useState<Record<string, ZoneCardSize>>(EMPTY_ZONE_SIZES);
  const appliedKeysRef = useRef<string[]>([]);
  const cardAspect = useMemo(() => cardAspectRatio, [cardAspectRatio]);

  const applyCssVars = useCallback((vars: Record<string, string>) => {
    if (typeof document === "undefined") return;

    const rootStyle = document.documentElement.style;

    for (const key of appliedKeysRef.current) {
      if (!(key in vars)) {
        rootStyle.removeProperty(key);
      }
    }

    for (const [key, value] of Object.entries(vars)) {
      rootStyle.setProperty(key, value);
    }

    appliedKeysRef.current = Object.keys(vars);
  }, []);

  const isCoarsePointer = useMemo(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(pointer: coarse)").matches,
    []
  );

  const normalizedColumnWeights = useMemo(() => {
    if (!layout) return [];
    const fallback = Array.from({ length: layout.cols }, () => 1);
    if (!columnWeights || columnWeights.length !== layout.cols) {
      return fallback;
    }
    return columnWeights.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
  }, [columnWeights, layout]);

  const normalizedRowWeights = useMemo(() => {
    if (!layout) return [];
    const fallback = Array.from({ length: layout.rows }, () => 1);
    if (!rowWeights || rowWeights.length !== layout.rows) {
      return fallback;
    }
    return rowWeights.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
  }, [rowWeights, layout]);

  useEffect(() => {
    if (
      !layout ||
      !view ||
      !boardRef.current ||
      typeof window === "undefined"
    ) {
      setStyleVars({});
      setZoneSizes(EMPTY_ZONE_SIZES);
      applyCssVars({});
      return;
    }

    const compactPileSet = compactPileIds ?? EMPTY_COMPACT_PILES;

    let rafId: number | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const compute = () => {
      const board = boardRef.current;
      if (!board) return;

      const rect = board.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const isLandscape = rect.width > rect.height;
      const baseFanRatio = isCoarsePointer ? (isLandscape ? 0.4 : 0.55) : 0.25;

      // Resolve grid gap to compute per-cell sizes.
      const computed = window.getComputedStyle(board);
      const zoneGapX =
        parseFloat(computed.columnGap || computed.gap || "8") || 0;
      const zoneGapY = parseFloat(computed.rowGap || computed.gap || "8") || 0;

      // Extract pile-gap from CSS variables (defaults to 24 if not found)
      const pileGap =
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue(
            "--pile-gap"
          )
        ) || 24;

      const totalGapX = zoneGapX * (layout.cols - 1);
      const availableWidthForCols = Math.max(rect.width - totalGapX, 0);
      const totalColumnWeight = normalizedColumnWeights.reduce(
        (sum, weight) => sum + weight,
        0
      );
      const safeWeightTotal = totalColumnWeight > 0 ? totalColumnWeight : 1;
      const colWidths = normalizedColumnWeights.map(
        (weight) => availableWidthForCols * (weight / safeWeightTotal)
      );
      const totalGapY = zoneGapY * (layout.rows - 1);
      const availableHeightForRows = Math.max(rect.height - totalGapY, 0);
      const totalRowWeight = normalizedRowWeights.reduce(
        (sum, weight) => sum + weight,
        0
      );
      const safeRowWeightTotal = totalRowWeight > 0 ? totalRowWeight : 1;
      const rowHeights = normalizedRowWeights.map(
        (weight) => availableHeightForRows * (weight / safeRowWeightTotal)
      );

      // Cap based on viewport; keep touch devices smaller but avoid undersizing landscape.
      const maxCap = isCoarsePointer
        ? Math.min(185, rect.height * 0.22)
        : Math.min(240, rect.height * 0.3);
      const minHeight = isCoarsePointer ? MIN_TOUCH_HEIGHT : 48;
      const normalChrome = isCoarsePointer
        ? PILE_CHROME_Y.coarse
        : PILE_CHROME_Y.fine;
      const compactChrome = isCoarsePointer ? 24 : 20;

      let limitingHeight = Number.POSITIVE_INFINITY;
      let fanRatio = baseFanRatio;
      let baseZoneBound = Number.POSITIVE_INFINITY;

      const pileCountById = new Map<string, number>();
      for (const pile of view.piles) {
        pileCountById.set(pile.id, pile.cards.length);
      }

      // Track if any pile forces us below the minimum with the base fan.
      let needsFanTightening = false;
      let maxAllowedFanForMinHeight = Number.POSITIVE_INFINITY;

      const getPileSlotSize = (
        zone: LayoutZone,
        currentFanRatio: number,
        activePileIds: string[]
      ) => {
        const colSpan = zone.cell.colspan ?? 1;
        const rowSpan = zone.cell.rowspan ?? 1;
        const colStart = zone.cell.col;
        const zoneWidth =
          colWidths
            .slice(colStart, colStart + colSpan)
            .reduce((sum, width) => sum + width, 0) +
          zoneGapX * (colSpan - 1);
        const rowStart = zone.cell.row;
        const zoneHeight =
          rowHeights
            .slice(rowStart, rowStart + rowSpan)
            .reduce((sum, height) => sum + height, 0) +
          zoneGapY * (rowSpan - 1);

        const pileSlots = Math.max(activePileIds.length, 1);

        let bestBound = -1;
        let bestSlot = { availableWidth: 0, availableHeight: 0 };

        // Pre-calculate max fanning factors for this zone's piles to help grid selection.
        // This ensures we pick a grid (cols vs rows) that favors the actual fanning direction.
        let maxHorizFanFactor = 1;
        let maxVertFanFactor = 1;
        let zoneMaxChrome = compactChrome;
        // The piles' widths in a single row, in card widths.
        let rowWidthFactors = 0;

        for (const pileId of activePileIds) {
          const count = pileCountById.get(pileId) ?? 0;
          const style = layout.pileStyles?.[pileId];
          const chrome = style?.hideTitle
            ? compactChrome
            : isHandPile(layout, pileId) &&
                layoutOrientation(pileId, layout, view) === "vertical"
              ? Math.max(normalChrome, 128)
              : normalChrome;
          zoneMaxChrome = Math.max(zoneMaxChrome, chrome);

          const orientation = layoutOrientation(pileId, layout, view);
          rowWidthFactors +=
            orientation === "horizontal" && count > 1
              ? 1 + currentFanRatio * (count - 1)
              : 1;
          if (count <= 1) continue;
          if (orientation === "horizontal") {
            maxHorizFanFactor = Math.max(
              maxHorizFanFactor,
              1 + currentFanRatio * (count - 1)
            );
          } else if (orientation === "vertical") {
            maxVertFanFactor = Math.max(
              maxVertFanFactor,
              1 + currentFanRatio * (count - 1)
            );
          }
        }

        // Try all possible (cols, rows) combinations that can hold the piles.
        const seatGrid =
          zone.handForPlayerId && zone.subgrid && zone.pileGrid
            ? zone.subgrid
            : null;
        const maxCols = seatGrid ? seatGrid.cols : pileSlots;
        for (let cols = 1; cols <= maxCols; cols++) {
          if (seatGrid && cols !== seatGrid.cols) continue;
          const rows = seatGrid ? seatGrid.rows : Math.ceil(pileSlots / cols);
          const gap = seatGrid
            ? parseFloat(seatGrid.gap ?? "") || pileGap
            : pileGap;
          const widthMinusGap = zoneWidth - gap * Math.max(cols - 1, 0);
          const heightMinusGap = seatGrid
            ? zoneHeight -
              gap * Math.max(rows - 1, 0) -
              20 * rows -
              (zone.showLabel ? 56 : 0)
            : zoneHeight - gap * Math.max(rows - 1, 0) - zoneMaxChrome * rows;

          // In one row a long fan takes the width the stacks beside it leave,
          // not an equal share: its slot is its part of the row's width.
          const availableWidth = Math.max(
            !seatGrid && rows === 1 && cols > 1
              ? ((widthMinusGap - ROW_PILE_SLACK_X * cols) *
                  maxHorizFanFactor) /
                  rowWidthFactors
              : widthMinusGap / cols,
            0
          );
          const availableHeight = Math.max(heightMinusGap / rows, 0);

          // Maximum height that fits considering both aspect ratio and fanning.
          const bound = Math.min(
            availableHeight / maxVertFanFactor,
            availableWidth / (cardAspect * maxHorizFanFactor)
          );

          if (bound > bestBound) {
            bestBound = bound;
            bestSlot = { availableWidth, availableHeight };
          }
        }

        return bestSlot;
      };

      for (const zone of layout.zones) {
        if (!zone.piles?.length) continue;
        const activePileIds = zone.piles.filter(
          (pileId) => !compactPileSet.has(pileId)
        );
        if (activePileIds.length === 0) continue;
        const { availableWidth, availableHeight } = getPileSlotSize(
          zone,
          baseFanRatio,
          activePileIds
        );

        const baseBound = Math.min(
          availableHeight,
          availableWidth / cardAspect
        );
        if (Number.isFinite(baseBound)) {
          baseZoneBound = Math.min(baseZoneBound, baseBound);
        }

        for (const pileId of activePileIds) {
          const count = pileCountById.get(pileId) ?? 0;
          const orientation = layoutOrientation(pileId, layout, view);
          if (count <= 1 || orientation === "other") continue;

          if (orientation === "horizontal") {
            const denom = cardAspect * (1 + baseFanRatio * (count - 1));
            const maxH = availableWidth / denom;
            limitingHeight = Math.min(limitingHeight, maxH);

            // If base fan overflows the minimum height, find a tighter fan that would fit.
            const allowedFan =
              (availableWidth / (minHeight * cardAspect) - 1) / (count - 1);
            maxAllowedFanForMinHeight = Math.min(
              maxAllowedFanForMinHeight,
              allowedFan
            );
            if (maxH < minHeight) needsFanTightening = true;
          } else if (orientation === "vertical") {
            const denom = 1 + baseFanRatio * (count - 1);
            const maxH = availableHeight / denom;
            limitingHeight = Math.min(limitingHeight, maxH);

            const allowedFan = (availableHeight / minHeight - 1) / (count - 1);
            maxAllowedFanForMinHeight = Math.min(
              maxAllowedFanForMinHeight,
              allowedFan
            );
            if (maxH < minHeight) needsFanTightening = true;
          }
        }
      }

      if (needsFanTightening) {
        // Reduce fan just enough to let minHeight fit, but keep a generous overlap on touch.
        const tightened = Math.max(
          isCoarsePointer ? MIN_FAN_RATIO_TOUCH : 0.2,
          Math.min(baseFanRatio, maxAllowedFanForMinHeight)
        );
        fanRatio = tightened;

        // Recompute limiting height with the tightened fan.
        limitingHeight = Number.POSITIVE_INFINITY;
        for (const zone of layout.zones) {
          if (!zone.piles?.length) continue;
          const activePileIds = zone.piles.filter(
            (pileId) => !compactPileSet.has(pileId)
          );
          if (activePileIds.length === 0) continue;
          const { availableWidth, availableHeight } = getPileSlotSize(
            zone,
            fanRatio,
            activePileIds
          );

          for (const pileId of activePileIds) {
            const count = pileCountById.get(pileId) ?? 0;
            const orientation = layoutOrientation(pileId, layout, view);
            if (count <= 1 || orientation === "other") continue;

            if (orientation === "horizontal") {
              const denom = cardAspect * (1 + fanRatio * (count - 1));
              limitingHeight = Math.min(limitingHeight, availableWidth / denom);
            } else if (orientation === "vertical") {
              const denom = 1 + fanRatio * (count - 1);
              limitingHeight = Math.min(
                limitingHeight,
                availableHeight / denom
              );
            }
          }
        }
      }

      // The card size each zone could have on its own, at the final fan.
      const zoneBounds = new Map<string, number>();
      for (const zone of layout.zones) {
        const activePileIds = (zone.piles ?? []).filter(
          (pileId) => !compactPileSet.has(pileId)
        );
        if (activePileIds.length === 0) continue;
        const { availableWidth, availableHeight } = getPileSlotSize(
          zone,
          fanRatio,
          activePileIds
        );
        let bound = Math.min(availableHeight, availableWidth / cardAspect);
        for (const pileId of activePileIds) {
          const count = pileCountById.get(pileId) ?? 0;
          const orientation = layoutOrientation(pileId, layout, view);
          if (count <= 1 || orientation === "other") continue;
          bound = Math.min(
            bound,
            orientation === "horizontal"
              ? availableWidth / (cardAspect * (1 + fanRatio * (count - 1)))
              : availableHeight / (1 + fanRatio * (count - 1))
          );
        }
        zoneBounds.set(zone.id, bound);
      }

      // A zone holding several piles beside no hand (the won piles, the
      // melds) is often the tightest on the table; it takes a smaller card
      // of its own rather than shrinking every card to fit it.
      const isCrowded = (zone: LayoutZone) =>
        zone.piles.length > 1 &&
        zone.piles.every((id) => !isHandPile(layout, id)) &&
        zone.id !== ownHandZoneId;
      const isVerticalHand = (zone: LayoutZone) =>
        zone.id !== ownHandZoneId &&
        zone.piles.length === 1 &&
        zone.piles.every(
          (id) =>
            isHandPile(layout, id) &&
            layoutOrientation(id, layout, view) === "vertical"
        );
      const sharedBounds = layout.zones
        .filter(
          (zone) =>
            zoneBounds.has(zone.id) && !isCrowded(zone) && !isVerticalHand(zone)
        )
        .map((zone) => zoneBounds.get(zone.id) as number);
      const combinedLimit =
        sharedBounds.length > 0
          ? Math.min(...sharedBounds)
          : Math.min(limitingHeight, baseZoneBound);

      if (!Number.isFinite(combinedLimit)) {
        const defaults = {
          "--card-height": `${DEFAULT_CARD_VARS.cardHeightPx}px`,
          "--card-width": `${DEFAULT_CARD_VARS.cardWidthPx}px`,
          "--fan-x": `${DEFAULT_CARD_VARS.cardWidthPx * baseFanRatio}px`,
          "--fan-y": `${DEFAULT_CARD_VARS.cardHeightPx * baseFanRatio}px`,
        };
        setStyleVars(defaults);
        applyCssVars(defaults);
        return;
      }

      const finalHeight = Math.min(
        Math.max(combinedLimit, HARD_MIN_HEIGHT),
        maxCap
      );
      const finalWidth = finalHeight * cardAspect;

      // The viewer's hand is sized to its own zone, up to 1.25 times the table's
      // cards, rather than to the tightest pile anywhere on the table.
      let ownHeight = finalHeight;
      const ownZone = ownHandZoneId
        ? layout.zones.find((zone) => zone.id === ownHandZoneId)
        : undefined;
      if (ownZone && ownZone.piles.length) {
        const slot = getPileSlotSize(ownZone, fanRatio, ownZone.piles);
        const n = Math.max(
          ...ownZone.piles.map((id) => pileCountById.get(id) ?? 0),
          1
        );
        ownHeight = Math.max(
          finalHeight,
          Math.min(
            slot.availableWidth / (cardAspect * (1 + fanRatio * (n - 1))),
            slot.availableHeight,
            finalHeight * OWN_HAND_MAX_SCALE
          )
        );
      }

      const vars = {
        "--card-height": `${finalHeight}px`,
        "--card-width": `${finalWidth}px`,
        "--fan-x": `${finalWidth * fanRatio}px`,
        "--fan-y": `${finalHeight * fanRatio}px`,
        "--own-card-height": `${ownHeight}px`,
        "--own-card-width": `${ownHeight * cardAspect}px`,
        "--own-fan-x": `${ownHeight * cardAspect * fanRatio}px`,
        "--own-fan-y": `${ownHeight * fanRatio}px`,
      };

      const nextZoneSizes: Record<string, ZoneCardSize> = {};
      for (const zone of layout.zones) {
        const bound = zoneBounds.get(zone.id);
        if (bound === undefined || (!isCrowded(zone) && !isVerticalHand(zone)))
          continue;
        if (zone.handForPlayerId && zone.subgrid && zone.pileGrid) {
          nextZoneSizes[zone.id] = {
            height: Math.min(maxCap, Math.max(bound, HARD_MIN_HEIGHT)),
            fan: fanRatio,
          };
        } else if (bound < finalHeight) {
          nextZoneSizes[zone.id] = {
            height: Math.max(bound, HARD_MIN_HEIGHT),
            fan: fanRatio,
          };
        }
      }

      setZoneSizes(nextZoneSizes);
      setStyleVars(vars);
      applyCssVars(vars);
    };

    // Debounced compute to avoid layout thrashing during rapid resize events
    const debouncedCompute = () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        if (rafId) {
          cancelAnimationFrame(rafId);
        }
        rafId = requestAnimationFrame(compute);
      }, 16); // ~60fps debounce
    };

    const observer = new ResizeObserver(debouncedCompute);
    observer.observe(boardRef.current);

    // Initial compute using rAF to avoid blocking first paint
    rafId = requestAnimationFrame(compute);

    return () => {
      observer.disconnect();
      if (rafId) {
        cancelAnimationFrame(rafId);
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      applyCssVars({});
    };
  }, [
    layout,
    view,
    isCoarsePointer,
    applyCssVars,
    cardAspect,
    compactPileIds,
    normalizedColumnWeights,
    normalizedRowWeights,
    ownHandZoneId,
  ]);

  return { boardRef, styleVars, zoneSizes };
}
