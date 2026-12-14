import React from "react";
import { useAtomValue } from "jotai";
import type { Scoreboard, SeatView } from "../../../shared/schemas";
import { highlightedScoreboardCellsAtom, playerIdAtom } from "../state";
import { gameWords, say } from "../i18n/gameText";
import { scoreText } from "../table/scoreText";
import { ScrollShadowWrapper } from "./ScrollShadowWrapper";
import { SuitText } from "./SuitText";
import { usePresentedView } from "../presenter/presented";

type Props = {
  scoreboard: Scoreboard;
  /** Leaves out the title, when what holds the grid already shows it. */
  hideTitle?: boolean;
};

const NO_SEATS: SeatView[] = [];

export function ScoreboardGrid({ scoreboard, hideTitle = false }: Props) {
  const { rows, cols, cells, title } = scoreboard;
  const highlightedMap = useAtomValue(highlightedScoreboardCellsAtom);
  const seats = usePresentedView()?.seats ?? NO_SEATS;
  const viewerSeatId = useAtomValue(playerIdAtom);
  const highlighted = new Set(highlightedMap[scoreboard.id] ?? []);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const gridRef = React.useRef<HTMLDivElement | null>(null);
  const [isCondensed, setIsCondensed] = React.useState(false);

  // For very tall scoreboards (like cribbage), use extra compact styling
  const isVeryTall = rows > 50;

  // Font sizes: very tall scoreboards need much smaller fonts
  const normalFontSize = isVeryTall
    ? "clamp(0.5rem, 1.2vw, 0.65rem)" // Cribbage: smaller
    : "var(--scoreboard-font-normal)"; // Normal games
  const condensedFontSize = isVeryTall
    ? "clamp(0.45rem, 1vw, 0.6rem)" // Cribbage: even smaller when condensed
    : "var(--scoreboard-font-condensed)"; // Normal games

  const cellPadding = isVeryTall ? "2px 8px" : "4px 12px";
  // A narrow docked board also gives up some of each cell's side padding.
  const condensedPadding = "4px 6px";

  React.useLayoutEffect(() => {
    const container = containerRef.current;
    const grid = gridRef.current;
    if (!container || !grid) return;

    const measureOverflow = () => {
      const prev = container.style.getPropertyValue("--scoreboard-font-size");
      const prevPadding = container.style.getPropertyValue(
        "--scoreboard-cell-fit"
      );
      container.style.setProperty("--scoreboard-font-size", normalFontSize);
      container.style.setProperty("--scoreboard-cell-fit", cellPadding);
      const overflow =
        grid.scrollWidth > grid.clientWidth ||
        grid.scrollHeight > grid.clientHeight;
      container.style.setProperty("--scoreboard-font-size", prev);
      container.style.setProperty("--scoreboard-cell-fit", prevPadding);
      setIsCondensed(overflow);
    };

    measureOverflow();
    const observer = new ResizeObserver(measureOverflow);
    observer.observe(container);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [rows, cols, cells, normalFontSize, cellPadding]);

  return (
    <div
      ref={containerRef}
      className="scoreboard w-full flex flex-col bg-surface-1 rounded-xl border border-surface-3 shadow-sm overflow-hidden"
      style={{
        viewTransitionName: "none",
        ["--scoreboard-font-size" as string]: isCondensed
          ? condensedFontSize
          : normalFontSize,
        ["--scoreboard-cell-fit" as string]: isCondensed
          ? condensedPadding
          : cellPadding,
      }}
    >
      {/* Title */}
      {title && !hideTitle && (
        <div className="scoreboard-title px-3 py-2 text-[11px] font-semibold text-ink-muted bg-surface-2/50 border-b border-surface-3">
          {typeof title === "string" ? gameWords(null, title) : say(title)}
        </div>
      )}

      {/* Grid Content with Scroll Shadows */}
      <ScrollShadowWrapper className="flex-1">
        <div
          ref={gridRef}
          className="w-full"
          style={{
            display: "grid",
            gridTemplateRows: `repeat(${rows}, auto)`,
            gridTemplateColumns: `repeat(${cols}, var(--scoreboard-column, minmax(max-content, 1fr)))`,
          }}
        >
          {cells.map((cell, idx) => {
            const rowSpan = cell.rowspan ?? 1;
            const colSpan = cell.colspan ?? 1;

            let justifyContent: React.CSSProperties["justifyContent"] =
              "flex-start";
            if (cell.align === "center") justifyContent = "center";
            if (cell.align === "right") justifyContent = "flex-end";

            const isHeader = cell.role === "header";
            const isTotal = cell.role === "total";
            const isSeparator = cell.role === "separator";

            const fontWeight = isHeader ? 700 : isTotal ? 600 : 400;
            const textColor = "text-ink";
            const bgClass = isHeader ? "bg-surface-2/60" : "";

            // Separator cells render as empty space
            const cellContent = isSeparator
              ? ""
              : scoreText(cell.text, seats, viewerSeatId);

            // Internal borders for table-like feel
            const borderClass =
              "border-b border-r border-surface-3/30 last:border-b-0";

            return (
              <div
                key={`${scoreboard.id}-${cell.row}-${cell.col}-${idx}`}
                data-score-role={cell.role ?? "value"}
                data-first-row={cell.row === 0 || undefined}
                className={`${textColor} ${bgClass} ${borderClass} ${
                  highlighted.has(`${scoreboard.id}:${cell.row}:${cell.col}`)
                    ? "animate-cell-pop"
                    : ""
                }`}
                style={{
                  gridRow: `${cell.row + 1} / span ${rowSpan}`,
                  gridColumn: `${cell.col + 1} / span ${colSpan}`,
                  // A very tall board keeps its compact rows everywhere.
                  padding: isVeryTall
                    ? cellPadding
                    : "var(--scoreboard-cell-padding, var(--scoreboard-cell-fit))",
                  display: "flex",
                  alignItems: "center",
                  justifyContent,
                  fontWeight,
                  fontVariantNumeric: "tabular-nums",
                  fontSize:
                    "max(var(--scoreboard-font-min, 0px), var(--scoreboard-font-size))",
                  whiteSpace: "var(--scoreboard-cell-wrap, nowrap)",
                }}
              >
                <SuitText text={cellContent} />
              </div>
            );
          })}
        </div>
      </ScrollShadowWrapper>
    </div>
  );
}
