import { say } from "../i18n/gameText";
import type { ActionGrid, ActionCell } from "../../../shared/schemas";
import { useAtomValue } from "jotai";
import { highlightedActionIdAtom, highlightedActionLabelAtom } from "../state";
import { useMemo } from "react";

interface Props {
  actions: ActionGrid;
  onActionClick: (actionId: string) => void;
  disabled?: boolean;
  orientation?: "horizontal" | "vertical";
  /**
   * Rows laid side by side, for a room wider than tall: with 2, the game's
   * first two rows share one line, in order, and so on.
   */
  fold?: number;
}

export function ActionsGrid({
  actions: given,
  onActionClick,
  disabled = false,
  orientation,
  fold = 1,
}: Props) {
  const highlightedActionId = useAtomValue(highlightedActionIdAtom);
  const highlightedActionLabel = useAtomValue(highlightedActionLabelAtom);

  const actions = useMemo(
    () => ({ ...given, cells: given.cells.filter((cell) => !cell.bar) }),
    [given]
  );

  const { rows, cols, cells, foldCols } = useMemo(() => {
    if (!actions) return { rows: 0, cols: 0, cells: [], foldCols: 0 };
    if (!orientation) {
      if (fold <= 1 || actions.cells.some((cell) => (cell.rowspan ?? 1) > 1)) {
        return { ...actions, foldCols: 0 };
      }
      // Headings stay over the folded rows, once for each fold. A narrow
      // column between folds keeps one fold's last heading off the next
      // fold's first.
      const span = actions.cols + 1;
      const headings = actions.cells.filter((cell) => cell.heading);
      const body = actions.cells.filter((cell) => !cell.heading);
      const top = Math.min(...body.map((cell) => cell.row));
      const headRow = headings.length > 0 ? top - 1 : top;
      return {
        rows:
          Math.ceil((actions.rows - (top - headRow)) / fold) + (top - headRow),
        cols: span * fold - 1,
        foldCols: actions.cols,
        cells: [
          ...Array.from({ length: fold }, (_, k) =>
            headings.map((cell) => ({
              ...cell,
              id: k === 0 ? cell.id : `${cell.id}~${k}`,
              row: headRow,
              col: cell.col + k * span,
            }))
          ).flat(),
          ...body.map((cell) => ({
            ...cell,
            row: top + Math.floor((cell.row - top) / fold),
            col: cell.col + ((cell.row - top) % fold) * span,
          })),
        ],
      };
    }

    // Flatten cells and sort by original position (row-major order)
    const flattenedCells = [...actions.cells].sort(
      (a, b) => a.row - b.row || a.col - b.col
    );

    if (orientation === "vertical") {
      return {
        rows: flattenedCells.length,
        cols: 1,
        foldCols: 0,
        cells: flattenedCells.map((cell, index) => ({
          ...cell,
          row: index,
          col: 0,
          rowspan: 1,
          colspan: 1,
        })),
      };
    } else {
      // horizontal
      return {
        rows: 1,
        cols: flattenedCells.length,
        foldCols: 0,
        cells: flattenedCells.map((cell, index) => ({
          ...cell,
          row: 0,
          col: index,
          rowspan: 1,
          colspan: 1,
        })),
      };
    }
  }, [actions, orientation, fold]);

  const isEmpty = rows === 0 || cols === 0 || cells.length === 0;

  // High density layouts (like Bridge keypad) need tighter spacing
  const isHighDensity = cols > 2;

  const firstRow = isEmpty ? 0 : Math.min(...cells.map((cell) => cell.row));
  const lastRow = isEmpty
    ? 0
    : Math.max(...cells.map((cell) => cell.row + (cell.rowspan || 1)));

  const folds = foldCols > 0 ? (cols + 1) / (foldCols + 1) : 1;
  // A column is never narrower than its heading or a button's label.
  const tracks = (count: number) =>
    `repeat(${count}, minmax(min-content, 1fr))`;
  const gridStyle = {
    display: "grid" as const,
    gridTemplateRows: `repeat(${lastRow - firstRow}, minmax(0, auto))`,
    gridTemplateColumns:
      foldCols > 0
        ? Array.from({ length: folds }, () => tracks(foldCols)).join(" 0.5rem ")
        : tracks(cols),
    gap: isHighDensity ? "4px" : "8px",
    // Intrinsic size, but constrained to container
    width: "auto",
    height: "auto",
    maxWidth: "100%",
    maxHeight: "100%",
  };

  return (
    <div
      className={`
        actions-grid w-full h-full bg-panel rounded-lg border border-surface-3 shadow-sm flex flex-col items-center justify-center overflow-hidden
        transition-opacity transition-transform duration-200
        ${isEmpty ? "opacity-40 scale-[0.98]" : "opacity-100 scale-100"}
        ${isHighDensity ? "p-1" : "p-2"}
      `}
      style={{ viewTransitionName: "none" }}
    >
      {isEmpty ? (
        <div className="w-full h-full flex items-center justify-center text-ink-muted/40">
          {highlightedActionLabel ? (
            <div className="animate-action-pop px-2 py-1.5 rounded-md bg-surface-2/60 border border-surface-3 text-[11px] font-semibold text-ink-muted">
              Last action: {say(highlightedActionLabel)}
            </div>
          ) : (
            /* Show a subtle "waiting" state with three dots - neutral and unobtrusive */
            <div className="text-3xl tracking-[0.3em]">•••</div>
          )}
        </div>
      ) : (
        <div
          className={
            rows === 1 &&
            cells.every(
              (cell, index) =>
                cell.col === index &&
                !cell.heading &&
                (cell.colspan ?? 1) === 1 &&
                (cell.rowspan ?? 1) === 1
            )
              ? "actions-single-row"
              : undefined
          }
          style={gridStyle}
        >
          {Array.from({ length: folds - 1 }, (_, k) => (
            <div
              key={`fold-gap-${k}`}
              className="action-fold-gap"
              aria-hidden="true"
              style={{
                gridColumn: `${(k + 1) * (foldCols + 1)}`,
                gridRow: "1 / -1",
              }}
            />
          ))}
          {cells.map((cell: ActionCell, index: number) => {
            const colSpan = cell.colspan || 1;
            const rowSpan = cell.rowspan || 1;

            if (cell.heading) {
              return (
                <div
                  key={`${cell.id}-${cell.row}-${cell.col}-${index}`}
                  className="action-heading"
                  style={{
                    gridColumn: `${cell.col + 1} / span ${colSpan}`,
                    gridRow: `${cell.row - firstRow + 1} / span ${rowSpan}`,
                  }}
                >
                  {say(cell.label)}
                </div>
              );
            }

            return (
              <button
                key={`${cell.id}-${cell.row}-${cell.col}-${index}`}
                data-testid={`action:${cell.id}`}
                disabled={disabled || !cell.enabled}
                onClick={() => onActionClick(cell.id)}
                style={{
                  gridColumn: `${cell.col + 1} / span ${colSpan}`,
                  gridRow: `${cell.row - firstRow + 1} / span ${rowSpan}`,
                  // Dynamic font size to handle dense layouts (Bridge) vs spacious ones
                  fontSize: "clamp(0.7rem, 1.5vw + 0.5rem, 0.95rem)",
                }}
                className={`
                  button-base button-primary rounded-md font-bold active:scale-[0.98]
                  flex items-center justify-center
                  w-full h-full
                  max-h-[80px] max-w-[240px]
                  leading-none
                  text-center whitespace-normal break-words
                  min-w-0
                  ${
                    isHighDensity
                      ? "min-h-9 min-w-9 px-1 py-1"
                      : "px-4 py-2 min-w-[80px] min-h-[40px]"
                  }
                  ${cell.id === highlightedActionId ? "animate-action-pop ring-2 ring-primary/60 is-last-action" : ""}
                `}
              >
                <span>{say(cell.label)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
