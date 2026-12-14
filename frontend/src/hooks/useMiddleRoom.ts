import { useLayoutEffect, type RefObject } from "react";

/** The room in the middle of the table, in viewport pixels. */
export type MiddleRoom = {
  left: number;
  top: number;
  width: number;
  height: number;
};

/** What a table draws its middle with: what to watch, and what to measure. */
export type MiddleRoomSource = {
  observe(): Element[];
  /** Null while there is nothing to measure. */
  measure(): MiddleRoom | null;
};

const EDGES = ["left", "top", "width", "height"] as const;

/**
 * Shares the middle of the table, the zones that hold piles but no hand, as
 * `--table-middle-*` variables on the table shell. A panel over the table (the
 * actions) centres on that room. Both ways of drawing a table, the grid and
 * the role table, publish it here, so the names and the rounding live once.
 * `source` must be stable between renders; a new one, or a changed
 * `measureAgain`, measures again.
 */
export function useMiddleRoom(
  anchor: RefObject<HTMLElement | null>,
  source: MiddleRoomSource | null,
  measureAgain?: unknown
): void {
  useLayoutEffect(() => {
    const shell = anchor.current?.closest<HTMLElement>(".game-layout");
    if (!shell || !source) return;
    const measure = () => {
      const room = source.measure();
      if (!room) return;
      for (const edge of EDGES) {
        shell.style.setProperty(
          `--table-middle-${edge}`,
          `${Math.round(room[edge])}px`
        );
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const target of source.observe()) observer.observe(target);
    return () => {
      observer.disconnect();
      for (const edge of EDGES) {
        shell.style.removeProperty(`--table-middle-${edge}`);
      }
    };
  }, [anchor, source, measureAgain]);
}
