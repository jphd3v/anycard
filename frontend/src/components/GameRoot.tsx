import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useAtom, useAtomValue } from "jotai";
import type {
  CardView,
  GameLayout,
  GameView,
  PileLayout,
} from "../../../shared/schemas";
import {
  actionsPanelHeightAtom,
  cardSetAtom,
  isEvaluatingMoveAtom,
  pileSortSelectionsAtom,
} from "../state";
import { useTableIntents } from "../table/TableIntentsContext";
import { Card } from "./Card";
import { Pile } from "./Pile";
import { Zone } from "./Zone";
import { teamCaption } from "../table/teamCaption";
import { RoleTable } from "./RoleTable";
import { useIsSmallTable } from "../table/smallTable";
import { isIdleEmptyPlace, playTargets } from "../table/emptyPlaces";
import {
  isHandPile,
  pileLayoutOf,
  resolvePile,
  sortIdFor,
} from "../table/resolvePile";
import type { LayoutZone } from "../../../shared/schemas";
import { ScoreboardGrid } from "./ScoreboardGrid";
import { ActionsGrid } from "./ActionsGrid";
import { FloatingActionOverlay } from "./FloatingActionOverlay";
import {
  calloutBySeatPod,
  type FloatingPoint,
} from "../table/calloutPlacement";
import { useCardSizing } from "../hooks/useCardSizing";
import { useMiddleRoom, type MiddleRoomSource } from "../hooks/useMiddleRoom";
import { roomUnderMiddle } from "../table/panelRoom";
import { ownHandZone, planGridTracks } from "../table/compactRails";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useCardSetAspectRatio } from "../hooks/useCardSetAspectRatio";
import { sfx } from "../utils/audio";
import { useRef } from "react";
import type { HighlightedWidget } from "../presenter/viewPresenter";
import type { FloatingDecoration } from "../presenter/floating";
import { usePositionedFloatingItems } from "../hooks/usePositionedFloatingItems";
import { t } from "../i18n";
import { AnimatedEllipsis } from "./AnimatedEllipsis";

const MOBILE_COMPACT_HANDS_QUERY =
  "(pointer: coarse) and ((max-width: 900px) or (max-height: 520px))";
const OWN_HAND_VARS = {
  "--card-height": "var(--own-card-height)",
  "--card-width": "var(--own-card-width)",
  "--fan-x": "var(--own-fan-x)",
  "--fan-y": "var(--own-fan-y)",
} as CSSProperties;
const zoneCardVars = (
  size: { height: number; fan: number } | undefined,
  aspect: number
) =>
  size
    ? ({
        "--card-height": `${size.height}px`,
        "--card-width": `${size.height * aspect}px`,
        "--fan-x": `${size.height * aspect * size.fan}px`,
        "--fan-y": `${size.height * size.fan}px`,
      } as CSSProperties)
    : undefined;
const NO_BUBBLES: FloatingDecoration[] = [];
const PILES = '[data-testid^="pile:"]';

interface Props {
  view: GameView;
  dealView?: GameView | null;
  /** No card is moving or waiting to move. */
  settled?: boolean;
  /** The table layout as drawn, already rotated for the viewer's seat. */
  layout: GameLayout | null;
  playerId: string;
  disabled?: boolean;
  highlightedWidget?: HighlightedWidget | null;
  actionBubbles?: FloatingDecoration[];
  onFloatingComplete?: (id: string) => void;
}

export function GameRoot({
  view,
  dealView,
  settled = true,
  layout,
  playerId,
  disabled = false,
  highlightedWidget = null,
  actionBubbles = NO_BUBBLES,
  onFloatingComplete,
}: Props) {
  const isEvaluatingMove = useAtomValue(isEvaluatingMoveAtom);
  const [activeCard, setActiveCard] = useState<CardView | null>(null);
  const [pileSortSelections, setPileSortSelections] = useAtom(
    pileSortSelectionsAtom
  );

  const tableRef = useRef<HTMLElement | null>(null);
  const dragCursorRef = useRef<string | null>(null);
  const isCompactMobileView = useMediaQuery(MOBILE_COMPACT_HANDS_QUERY);
  const isSmallTable = useIsSmallTable();
  const [expandedOpponentHands, setExpandedOpponentHands] = useState<
    Set<string>
  >(new Set());
  const localSeatId = playerId;

  const zoneProxyPileIds = useMemo(() => {
    const map = new Map<string, string>();
    for (const zone of layout?.zones ?? []) {
      if (!zone?.id || !Array.isArray(zone.piles)) continue;
      if (zone.piles.length !== 1) continue;
      const pileId = zone.piles[0];
      if (typeof pileId !== "string" || pileId.length === 0) continue;
      map.set(`zone-proxy-${zone.id}`, pileId);
    }
    return map;
  }, [layout]);

  // The phone's role table keeps other seats' hands out of sight at their
  // pods, where their cards must be drawn for dealt cards to travel to;
  // a compact summary there drew none, so the cards faded where they began.
  const usesRoleTable =
    isSmallTable && !!view.seats?.some((seat) => seat.seatId === localSeatId);
  const isCompactModeEnabled =
    isCompactMobileView &&
    !!layout?.mobileCompactOpponentHands &&
    !usesRoleTable;

  const compactOpponentHandPileIds = useMemo(() => {
    const compactIds = new Set<string>();
    if (!isCompactModeEnabled) return compactIds;

    for (const pile of view.piles) {
      const isOpponentHand =
        isHandPile(layout, pile.id) &&
        typeof pile.ownerId === "string" &&
        pile.ownerId !== localSeatId;
      if (!isOpponentHand) continue;
      if (expandedOpponentHands.has(pile.id)) continue;
      compactIds.add(pile.id);
    }

    return compactIds;
  }, [
    expandedOpponentHands,
    isCompactModeEnabled,
    layout,
    localSeatId,
    view.piles,
  ]);

  // The zone holding the viewer's own hand: its row gets a larger share of
  // the table and its cards their own size.
  const ownHand = useMemo(
    () => ownHandZone(layout, view.piles, localSeatId),
    [layout, view.piles, localSeatId]
  );
  const targets = useMemo(() => playTargets(view), [view]);
  const pilesOnTable = useMemo(
    () => new Set(layout?.zones.flatMap((zone) => zone.piles) ?? []),
    [layout]
  );

  const tracks = useMemo(
    () =>
      layout
        ? planGridTracks({
            layout,
            piles: view.piles,
            compactPileIds: compactOpponentHandPileIds,
            ownHand,
          })
        : null,
    [compactOpponentHandPileIds, layout, ownHand, view.piles]
  );
  const columnWeights = tracks?.columnWeights;
  const rowWeights = tracks?.rowWeights;
  const gridTemplateColumns = tracks?.gridTemplateColumns ?? "";
  const gridTemplateRows = tracks?.gridTemplateRows ?? "";

  useEffect(() => {
    setExpandedOpponentHands((prev) => {
      if (!isCompactModeEnabled) {
        return prev.size === 0 ? prev : new Set<string>();
      }

      let changed = false;
      const visiblePileIds = new Set(view.piles.map((pile) => pile.id));
      const next = new Set<string>();
      for (const pileId of prev) {
        if (visiblePileIds.has(pileId)) {
          next.add(pileId);
        } else {
          changed = true;
        }
      }
      if (!changed && next.size === prev.size) return prev;
      return next;
    });
  }, [isCompactModeEnabled, view.piles]);

  useEffect(() => {
    setExpandedOpponentHands(new Set<string>());
  }, [view.gameId]);

  const cardSetId = useAtomValue(cardSetAtom);
  const cardAspectRatio = useCardSetAspectRatio(cardSetId);
  const mySeat = view.seats?.find((s) => s.seatId === localSeatId);
  const isAutomatedSeat = !!mySeat && mySeat.bot;
  const uiDisabled = disabled || isEvaluatingMove || isAutomatedSeat;
  const sizingView =
    dealView &&
    Object.values(layout?.pileStyles ?? {}).some((style) => style.over)
      ? dealView
      : view;
  const panelHeight = useAtomValue(actionsPanelHeightAtom);
  const { boardRef, styleVars, zoneSizes, rowTemplate } = useCardSizing(
    layout,
    sizingView,
    cardAspectRatio,
    compactOpponentHandPileIds,
    columnWeights,
    rowWeights,
    ownHand?.id,
    panelHeight
  );
  // A panel over the table (the actions) centres on the middle, the zones
  // that hold piles but no hand, or on the band under the middle's cards when
  // it fits there (table/panelRoom.ts). The grid shares that room as
  // variables, as RoleTable does for its own middle.
  const middleRoom = useMemo<MiddleRoomSource | null>(
    () =>
      usesRoleTable
        ? null
        : {
            observe: () =>
              boardRef.current
                ? [
                    boardRef.current,
                    ...boardRef.current.querySelectorAll(PILES),
                  ]
                : [],
            measure: () => {
              const board = boardRef.current;
              if (!board) return null;
              const zones = [
                ...board.querySelectorAll(":scope > [data-middle]"),
              ];
              if (zones.length === 0) return null;
              const rects = zones.map((zone) => zone.getBoundingClientRect());
              const inMiddle = (el: Element) =>
                zones.some((zone) => zone.contains(el));
              const drawn = [...board.querySelectorAll(PILES)];
              return roomUnderMiddle(
                {
                  left: Math.min(...rects.map((rect) => rect.left)),
                  top: Math.min(...rects.map((rect) => rect.top)),
                  right: Math.max(...rects.map((rect) => rect.right)),
                  bottom: Math.max(...rects.map((rect) => rect.bottom)),
                },
                drawn.filter(inMiddle).map((el) => el.getBoundingClientRect()),
                [
                  ...drawn.filter((el) => !inMiddle(el)),
                  ...board.querySelectorAll(".seat-pod"),
                ].map((el) => el.getBoundingClientRect()),
                board.getBoundingClientRect().bottom,
                panelHeight
              );
            },
          },
    [boardRef, usesRoleTable, panelHeight]
  );
  // The layout's zones are what is measured, so a new layout measures again.
  useMiddleRoom(boardRef, middleRoom, layout);
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const resolveBubblePosition = useCallback(
    (item: FloatingDecoration): FloatingPoint | null => {
      if (item.kind !== "action") return null;
      return calloutBySeatPod(tableRef.current, item.seatId);
    },
    []
  );
  const floatingActions = usePositionedFloatingItems(
    actionBubbles,
    resolveBubblePosition
  );
  const handleRemoveFloatingAction = useCallback(
    (id: string) => onFloatingComplete?.(id),
    [onFloatingComplete]
  );

  useEffect(() => {
    return () => {
      if (dragCursorRef.current !== null) {
        document.body.style.cursor = dragCursorRef.current;
        dragCursorRef.current = null;
      }
    };
  }, []);

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      if (isAutomatedSeat) return;
      const card = event.active.data.current?.card as CardView | undefined;
      if (card) {
        sfx.play("lift");
        setActiveCard(card);
      }
      if (dragCursorRef.current === null) {
        dragCursorRef.current = document.body.style.cursor;
      }
      document.body.style.cursor = "grabbing";
    },
    [isAutomatedSeat]
  );

  const tableIntents = useTableIntents();
  const actor = useMemo(() => ({ view, seatId: playerId }), [view, playerId]);

  const handleActionClick = useCallback(
    (actionName: string) => {
      if (tableIntents.pressAction(actor, actionName)) sfx.play("action");
    },
    [actor, tableIntents]
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      if (isAutomatedSeat) return;
      if (dragCursorRef.current !== null) {
        document.body.style.cursor = dragCursorRef.current;
        dragCursorRef.current = null;
      }
      setActiveCard(null);
      const { active, over } = event;

      if (!active || !over || !playerId) return sfx.play("tuck");

      const fromPileId = active.data.current?.pileId as string | undefined;
      const cardId = active.data.current?.cardId as number | undefined;

      // Resolve the target pile ID from the 'over' element.
      // It might be a direct pile ID or a 'zone-proxy' data payload.
      const overData = over.data.current;
      let toPileId =
        (overData?.pileId as string | undefined) ??
        (typeof over.id === "string" ? over.id : undefined);
      if (toPileId && zoneProxyPileIds.has(toPileId)) {
        toPileId = zoneProxyPileIds.get(toPileId);
      }

      const isSortableDrag =
        typeof active.id === "string" && active.id.startsWith("sortable-");
      const isSamePile = fromPileId === toPileId;
      // Dropping a card back where it was is only meaningful as a reorder.
      if (isSamePile) sfx.play("tuck");
      if (isSamePile && !isSortableDrag) return;
      if (!fromPileId || !toPileId || typeof cardId !== "number") return;

      if (!isSamePile) {
        tableIntents.moveCard(actor, { fromPileId, toPileId, cardId }, "drag");
        return;
      }

      const pile = view.piles.find((p) => p.id === fromPileId);
      const fromIndex = pile?.cards.findIndex((c) => c.id === cardId) ?? -1;
      if (!pile || fromIndex === -1) return;
      const overCardId = over.data.current?.cardId as number | undefined;
      const toIndex =
        typeof over.id === "string" &&
        over.id.startsWith("sortable-") &&
        typeof overCardId === "number"
          ? pile.cards.findIndex((c) => c.id === overCardId)
          : fromIndex;
      if (toIndex === -1) return;
      tableIntents.reorderCard(actor, {
        pileId: fromPileId,
        cardId,
        fromIndex,
        toIndex,
      });
    },
    [
      actor,
      isAutomatedSeat,
      playerId,
      tableIntents,
      view.piles,
      zoneProxyPileIds,
    ]
  );

  const handleDragCancel = useCallback(() => {
    sfx.play("tuck");
    if (dragCursorRef.current !== null) {
      document.body.style.cursor = dragCursorRef.current;
      dragCursorRef.current = null;
    }
    setActiveCard(null);
  }, []);

  useEffect(() => {
    if (!layout?.pileStyles) {
      setPileSortSelections({});
      return;
    }

    setPileSortSelections((prev) => {
      const next: Record<string, string> = {};
      for (const [pileId, style] of Object.entries(layout.pileStyles ?? {})) {
        const sortId = sortIdFor(style, prev[pileId]);
        if (sortId) next[pileId] = sortId;
      }
      return next;
    });
  }, [layout, view.rulesId, setPileSortSelections]);

  const toggleOpponentHandCompact = useCallback(
    (pileId: string) => {
      if (!isCompactModeEnabled) return;
      setExpandedOpponentHands((prev) => {
        const next = new Set(prev);
        if (next.has(pileId)) {
          next.delete(pileId);
        } else {
          next.add(pileId);
        }
        return next;
      });
    },
    [isCompactModeEnabled]
  );

  const omitPlace = (pile: GameView["piles"][number]) =>
    isIdleEmptyPlace(pile, targets) &&
    !layout?.pileStyles?.[pile.id]?.keepPlace;

  const renderPileFromLayout = (
    pileId: string,
    zone?: LayoutZone,
    // A pile in a zone has its name above it; the role table says what it wants.
    options: {
      hideTitle?: boolean;
      layout?: PileLayout;
      nameAbove?: boolean;
    } = { nameAbove: true }
  ) => {
    const basePile = view.piles.find((p) => p.id === pileId);
    if (!basePile) return null;
    const pairedZone = zone?.piles.some((id) => {
      const under = layout?.pileStyles?.[id]?.over;
      return under && zone.piles.includes(under);
    });
    const dealPile = pairedZone
      ? dealView?.piles.find((p) => p.id === pileId)
      : null;
    const dealCount = dealPile?.cards.length ?? 0;
    const dealLayout = pileLayoutOf(basePile, layout?.pileStyles?.[pileId]);
    const reserve =
      dealCount > 0
        ? {
            minWidth:
              dealLayout === "horizontal"
                ? `calc(var(--card-width) + ${dealCount - 1} * var(--fan-x))`
                : "var(--card-width)",
            minHeight:
              dealLayout === "vertical"
                ? `calc(var(--card-height) + ${dealCount - 1} * var(--fan-y))`
                : "var(--card-height)",
          }
        : null;
    if (omitPlace(basePile)) {
      return reserve ? <div style={reserve} /> : null;
    }

    const pileToRender = resolvePile(
      basePile,
      layout,
      pileSortSelections,
      localSeatId,
      view.seats,
      { layout: options.layout }
    );
    const { style: override } = pileToRender;

    const isSinglePileZone = zone?.piles.length === 1;
    const displayName = isSinglePileZone ? pileToRender.label : undefined;

    const allowReorder = pileToRender.allowReorder;
    const isOpponentHandPile = pileToRender.isOpponentHand;
    const canUseCompactMode = isCompactModeEnabled && isOpponentHandPile;
    const isCompact =
      canUseCompactMode && compactOpponentHandPileIds.has(pileId);

    const pile = (
      <Pile
        key={pileId}
        pile={pileToRender}
        className={override?.className}
        disabled={uiDisabled}
        displayName={displayName}
        hideTitle={options.hideTitle ?? override?.hideTitle}
        nameAbove={options.nameAbove}
        showDetails={override?.showDetails}
        allowReorder={allowReorder}
        isProxyTarget={isSinglePileZone}
        compact={isCompact}
        onToggleCompact={
          canUseCompactMode
            ? () => toggleOpponentHandCompact(pileId)
            : undefined
        }
      />
    );
    return reserve ? (
      <div
        style={{ ...reserve, display: "flex", justifyContent: "flex-start" }}
      >
        {pile}
      </div>
    ) : (
      pile
    );
  };

  const renderZoneContent = (zone: LayoutZone) => {
    if (zone.widget === "actions" && view.actions) {
      // Only a bidding keypad is docked; other actions are bar buttons.
      if (!view.actions.keypad) return null;
      return (
        <ActionsGrid
          actions={view.actions}
          onActionClick={handleActionClick}
          disabled={uiDisabled}
          orientation={zone.actionOrientation}
        />
      );
    }
    if (zone.widget === "scoreboards" && view.scoreboards) {
      return (
        <div
          className="flex flex-col w-full h-full justify-center"
          style={{ gap: "var(--zone-gap, 0.5rem)" }}
        >
          {view.scoreboards.map((sb) => (
            <ScoreboardGrid key={sb.id} scoreboard={sb} />
          ))}
        </div>
      );
    }

    return (
      <div
        className="w-full h-full flex flex-wrap items-start justify-start overflow-hidden"
        style={{ gap: "var(--pile-gap, 0.5rem)" }}
      >
        {zone.piles.map((pileId) => renderPileFromLayout(pileId, zone))}
      </div>
    );
  };

  const renderLayout = () => {
    if (!layout) {
      return (
        <div className="w-full h-full flex items-center justify-center p-8 text-ink-muted">
          <AnimatedEllipsis text={t("Loading the table…")} />
        </div>
      );
    }

    if (isSmallTable && mySeat) {
      return (
        <RoleTable
          view={view}
          dealView={dealView}
          tableSettled={settled}
          layout={layout}
          viewerSeatId={localSeatId}
          onTable={pilesOnTable}
          cardAspect={cardAspectRatio}
          renderPile={(pileId, options) =>
            renderPileFromLayout(pileId, undefined, options)
          }
        />
      );
    }

    // Let a single column of play use the full cloth until a side area
    // has cards or a place the player can use.
    const idle = new Set(view.piles.filter(omitPlace).map((pile) => pile.id));
    const inHandColumn = (zone: LayoutZone) =>
      zone.cell.col === ownHand?.cell.col &&
      (zone.cell.colspan ?? 1) === (ownHand.cell.colspan ?? 1);
    const oneColumn =
      ownHand &&
      layout.zones.every(
        (zone) =>
          inHandColumn(zone) ||
          (!zone.widget &&
            !zone.showLabel &&
            zone.piles.every((id) => idle.has(id)))
      );

    return (
      <div
        className="w-full h-full flex items-center justify-center"
        style={{ padding: "var(--table-padding)" }}
      >
        <div
          ref={boardRef}
          className="w-full h-full grid"
          style={{
            ...styleVars,
            // CSS GRID MAGIC:
            // 1fr = distribute space equally
            // minmax(0, ...) = allow shrinking below content size (prevents overflow)
            gridTemplateRows:
              rowTemplate ||
              gridTemplateRows ||
              `repeat(${layout.rows}, minmax(0, 1fr))`,
            gridTemplateColumns:
              gridTemplateColumns || `repeat(${layout.cols}, minmax(0, 1fr))`,
            gap: "var(--zone-gap)",

            // Constrain to viewport so it never scrolls
            maxHeight: "100%",
            maxWidth: "100%",
          }}
        >
          {layout.zones.map((zone) => {
            const { row, col, rowspan = 1, colspan = 1 } = zone.cell;
            if (oneColumn && !inHandColumn(zone)) return null;

            // Check if this zone holds a widget
            const isWidgetZone =
              zone.widget === "actions" || zone.widget === "scoreboards";
            const isHighlighted = highlightedWidget === zone.widget;
            const isMiddle =
              !isWidgetZone &&
              zone.piles.length > 0 &&
              zone.piles.every((pileId) => !isHandPile(layout, pileId));

            // Cards a team shares make one area, named for the partners.
            const team = isWidgetZone
              ? null
              : teamCaption(
                  view.piles,
                  zone.piles,
                  view.seats ?? [],
                  localSeatId
                );

            return (
              <div
                key={zone.id}
                data-team-area={team ? "" : undefined}
                data-middle={isMiddle || undefined}
                data-own-hand={zone.id === ownHand?.id || undefined}
                className={`relative min-h-0 min-w-0 transition-all duration-700 rounded-xl ${
                  isHighlighted
                    ? "ring-2 ring-primary/50 shadow-[0_10px_30px_rgba(0,0,0,0.2)] scale-[1.03] z-[var(--layer-table-label)]"
                    : ""
                }`}
                style={{
                  gridRow: `${row + 1} / span ${rowspan}`,
                  gridColumn: oneColumn
                    ? "1 / -1"
                    : `${col + 1} / span ${colspan}`,
                  ...(zone.id === ownHand?.id ? OWN_HAND_VARS : {}),
                  ...zoneCardVars(zoneSizes[zone.id], cardAspectRatio),
                }}
              >
                {isWidgetZone ? (
                  <div
                    data-widget-zone={zone.id}
                    className="w-full h-full flex items-center justify-center"
                  >
                    {renderZoneContent(zone)}
                  </div>
                ) : (
                  <>
                    {team && <div className="team-area-caption">{team}</div>}
                    <Zone
                      zone={zone}
                      renderPile={renderPileFromLayout}
                      disabled={uiDisabled}
                    />
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <section ref={tableRef} className="game-table w-full h-full">
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        {renderLayout()}
        <DragOverlay dropAnimation={null} style={styleVars}>
          {activeCard ? (
            <Card
              card={activeCard}
              className="pointer-events-none shadow-floating"
              // No more transform scale here, CSS vars handle size
            />
          ) : null}
        </DragOverlay>
        <FloatingActionOverlay
          actions={floatingActions}
          onComplete={handleRemoveFloatingAction}
          viewTransitionName="action-overlay"
        />
      </DndContext>
    </section>
  );
}
