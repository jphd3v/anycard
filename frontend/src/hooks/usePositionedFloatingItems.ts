import { useMemo, useRef } from "react";
import type { FloatingActionItem } from "../components/FloatingActionOverlay";
import type { FloatingPoint } from "../table/calloutPlacement";
import type { FloatingDecoration } from "../presenter/floating";

/**
 * Places floating decorations on screen. Each item is positioned once, when it
 * first appears, so a bubble does not follow its anchor while it animates.
 * Items whose anchor cannot be found are not shown.
 */
export function usePositionedFloatingItems(
  items: FloatingDecoration[],
  resolve: (item: FloatingDecoration) => FloatingPoint | null
): FloatingActionItem[] {
  const positionsRef = useRef(new Map<string, FloatingPoint | null>());

  return useMemo(() => {
    const known = positionsRef.current;
    const positions = new Map<string, FloatingPoint | null>();
    const placed: FloatingActionItem[] = [];
    for (const item of items) {
      const point = known.has(item.id)
        ? (known.get(item.id) ?? null)
        : resolve(item);
      positions.set(item.id, point);
      if (!point) continue;
      placed.push({
        id: item.id,
        label: item.label,
        ...point,
        durationMs: item.kind === "announcement" ? item.durationMs : undefined,
        steady: item.kind === "announcement" && item.steady,
      });
    }
    positionsRef.current = positions;
    return placed;
  }, [items, resolve]);
}
