import { useCallback, useRef } from "react";

const MARGIN = 4;

/**
 * A ref that shifts its element sideways, never more than it needs, so that it
 * stays inside the table: a label centred on a pile at the screen's edge would
 * otherwise hang off it. It shifts by a margin, as the element's own
 * centring may already use `translate`. Piles move as the table eases into
 * place without changing size, so the element is placed again whenever the
 * table settles.
 */
export function useKeepInView<T extends HTMLElement>() {
  const stop = useRef<(() => void) | null>(null);
  return useCallback((element: T | null) => {
    stop.current?.();
    stop.current = null;
    if (!element) return;
    const table = element.closest('[data-testid="game-table"]');
    const place = () => {
      element.style.marginLeft = "";
      const box = element.getBoundingClientRect();
      const edges = table?.getBoundingClientRect();
      const left = Math.max(edges?.left ?? 0, 0) + MARGIN;
      const right =
        Math.min(edges?.right ?? window.innerWidth, window.innerWidth) - MARGIN;
      let shift = 0;
      if (box.left < left) shift = left - box.left;
      else if (box.right > right) shift = right - box.right;
      if (shift) element.style.marginLeft = `${shift}px`;
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(element);
    const settled = new MutationObserver(() => {
      if (table?.getAttribute("data-table-settled") === "true") {
        requestAnimationFrame(place);
      }
    });
    if (table) {
      settled.observe(table, {
        attributes: true,
        attributeFilter: ["data-table-settled"],
      });
    }
    window.addEventListener("resize", place);
    stop.current = () => {
      resized.disconnect();
      settled.disconnect();
      window.removeEventListener("resize", place);
    };
  }, []);
}
