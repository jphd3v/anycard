import { useDroppable } from "@dnd-kit/core";
import { useAtomValue } from "jotai";
import type { LayoutZone } from "../../../shared/schemas";
import { playerIdAtom } from "../state";
import { gameWords } from "../i18n/gameText";
import { MoveTargetRing } from "./MoveTargetRing";
import { SeatPod } from "./SeatPod";
import { turnSeat } from "../table/turnSeat";
import { useMoveTargets } from "../table/moveGesture";
import { usePresentedView } from "../presenter/presented";

interface Props {
  zone: LayoutZone;
  renderPile: (pileId: string, zone?: LayoutZone) => React.ReactNode;
  disabled?: boolean;
}

export function Zone({ zone, renderPile, disabled }: Props) {
  const isSinglePileZone = zone.piles.length === 1;
  const singlePileId = zone.piles[0];

  const view = usePresentedView();
  const myPlayerId = useAtomValue(playerIdAtom);
  const gesture = useMoveTargets(
    view && myPlayerId ? { view, seatId: myPlayerId } : null
  );
  const isClickMoveActive = gesture.tapMode;

  const handleZoneClick = (e: React.MouseEvent) => {
    if (!gesture.chosen || !isDropTarget) return;
    e.stopPropagation();
    gesture.playTo(singlePileId);
  };

  const { setNodeRef, isOver } = useDroppable({
    id: `zone-proxy-${zone.id}`,
    disabled: !isSinglePileZone || disabled,
    data: {
      type: "zone-proxy",
      pileId: singlePileId,
    },
  });

  const isDropTarget = isSinglePileZone && gesture.mayDropOn(singlePileId);

  const isHandZone = !!zone.handForPlayerId;
  const containsHand = zone.piles.some(
    (id) => view?.piles.find((pile) => pile.id === id)?.role === "hand"
  );
  const ownerSeat = view?.seats?.find((s) => s.seatId === zone.handForPlayerId);
  const isBot = !ownerSeat || ownerSeat.bot;
  const ownerName =
    (ownerSeat?.name && gameWords(null, ownerSeat.name)) ||
    zone.handForPlayerId;
  const isMine = zone.handForPlayerId === myPlayerId;

  // Match original container styles exactly
  const containerClass = `relative flex items-center justify-center rounded-xl border transition-all duration-200 w-full h-full min-h-0 min-w-0 border-white/10 bg-black/5 ${
    isDropTarget ? "cursor-pointer" : ""
  }`;

  const rotationStyle =
    zone.rotation !== undefined
      ? { transform: `rotate(${zone.rotation}deg)` }
      : undefined;

  const animationStyle: React.CSSProperties = { ...rotationStyle };

  const labelElement =
    zone.label && zone.showLabel && !isSinglePileZone ? (
      <div
        data-zone-label
        className="absolute top-0 inset-x-0 flex justify-center pt-2 pointer-events-none z-[var(--layer-table-label)]"
      >
        {isHandZone ? (
          <SeatPod
            seatId={zone.handForPlayerId ?? ""}
            name={ownerName ?? ""}
            isMine={isMine}
            isBot={isBot}
            isTurn={
              !!view &&
              turnSeat(view, myPlayerId ?? null) === zone.handForPlayerId
            }
            cardCount={zone.piles.reduce(
              (sum, id) =>
                sum + (view?.piles.find((p) => p.id === id)?.cards.length ?? 0),
              0
            )}
            status={ownerSeat?.status}
            role={ownerSeat?.role}
            calls={ownerSeat?.calls}
            holder={ownerSeat?.ownerLabel}
            presence={ownerSeat?.presence}
          />
        ) : (
          <span className="text-[11px] font-semibold tracking-wide text-ink-muted leading-none">
            {gameWords(null, zone.label)}
          </span>
        )}
      </div>
    ) : null;

  // Use subgrid if configured, otherwise use flexbox (backward compatible)
  if (zone.subgrid && zone.pileGrid) {
    const gridStyle = {
      display: "grid",
      gridTemplateRows: `repeat(${zone.subgrid.rows}, auto)`,
      gridTemplateColumns: `repeat(${zone.subgrid.cols}, auto)`,
      gap: zone.subgrid.gap ?? "var(--pile-gap, 8px)",
      paddingTop: zone.handForPlayerId && zone.showLabel ? 56 : 0,
    };

    return (
      <div
        ref={isSinglePileZone ? setNodeRef : null}
        data-zone={zone.id}
        className={containerClass}
        onClick={isClickMoveActive ? handleZoneClick : undefined}
        style={animationStyle}
      >
        {isDropTarget && (
          <MoveTargetRing
            over={isOver}
            className="rounded-xl z-[var(--layer-zone-ring)]"
          />
        )}
        {labelElement}
        <div style={gridStyle}>
          {zone.piles.map((pileId) => {
            const cell = zone.pileGrid![pileId];
            if (!cell) return null;

            const gridItemStyle = {
              gridRow: cell.rowspan
                ? `${cell.row + 1} / span ${cell.rowspan}`
                : cell.row + 1,
              gridColumn: cell.colspan
                ? `${cell.col + 1} / span ${cell.colspan}`
                : cell.col + 1,
            };

            return (
              <div
                key={pileId}
                style={gridItemStyle}
                className="min-w-0 min-h-0 flex items-center justify-center"
              >
                {renderPile(pileId, zone)}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Default flexbox rendering (backward compatible)
  const contentClass = `w-full h-full flex ${
    zone.pileOrientation === "vertical" ? "flex-col" : "flex-wrap"
  } items-center justify-center ${
    containsHand ? "overflow-visible" : "overflow-hidden"
  }`;

  return (
    <div
      ref={isSinglePileZone ? setNodeRef : null}
      data-zone={zone.id}
      className={containerClass}
      onClick={isClickMoveActive ? handleZoneClick : undefined}
      style={animationStyle}
    >
      {isDropTarget && (
        <MoveTargetRing
          over={isOver}
          className="rounded-xl z-[var(--layer-zone-ring)]"
        />
      )}
      {labelElement}
      <div
        className={contentClass}
        style={{
          gap: "var(--pile-gap, 8px)",
          ...(containsHand &&
          zone.cell.row === 0 &&
          (zone.cell.rowspan ?? 1) === 1
            ? { paddingBottom: 24 }
            : {}),
        }}
      >
        {zone.piles.map((pileId) => renderPile(pileId, zone))}
      </div>
    </div>
  );
}
