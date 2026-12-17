import { useDroppable, useDraggable } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  horizontalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CSSProperties, useState } from "react";
import { MoveTargetRing } from "./MoveTargetRing";
import { SeatPod } from "./SeatPod";
import { othersHandCards } from "../table/handFaces";
import { useAtomValue } from "jotai";
import { playerIdAtom } from "../state";
import type { CardView } from "../../../shared/schemas";
import { Card } from "./Card";
import { useTableIntents } from "../table/TableIntentsContext";
import type { ResolvedPile } from "../table/resolvePile";
import { cardName } from "../utils/cardName";
import { SuitText } from "./SuitText";
import { turnSeat } from "../table/turnSeat";
import { t } from "../i18n";
import { gameWords, say } from "../i18n/gameText";
import { useMoveTargets } from "../table/moveGesture";
import { useKeepInView } from "../table/keepInView";
import { usePresentedView } from "../presenter/presented";

interface Props {
  pile: ResolvedPile;
  className?: string;
  disabled?: boolean;
  displayName?: string;
  hideTitle?: boolean;
  /** Names the pile above it while it has cards, as its empty place does. */
  nameAbove?: boolean;
  showDetails?: boolean;
  isProxyTarget?: boolean;
  allowReorder?: boolean;
  compact?: boolean;
  onToggleCompact?: () => void;
}

function DraggableCard({
  card,
  pileId,
  disabled,
  isMoveTarget,
  dimImmovable,
  cardIndex,
}: {
  card: CardView;
  pileId: string;
  disabled: boolean;
  isMoveTarget?: boolean;
  dimImmovable?: boolean;
  cardIndex?: number;
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: `pile-${pileId}-card-${card.id}`,
    disabled,
    data: { pileId, cardId: card.id, card },
  });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={cardName(card)}
      style={{ opacity: isDragging ? 0 : 1 }}
      className={
        disabled ? "cursor-not-allowed" : "cursor-grab active:cursor-grabbing"
      }
    >
      <Card
        card={card}
        index={cardIndex}
        pileId={pileId}
        isMoveTarget={isMoveTarget}
        dimImmovable={dimImmovable}
      />
    </div>
  );
}

function SortableCard({
  card,
  pileId,
  disabled,
  isMoveTarget,
  dimImmovable,
  cardIndex,
}: {
  card: CardView;
  pileId: string;
  disabled: boolean;
  isMoveTarget?: boolean;
  dimImmovable?: boolean;
  cardIndex?: number;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `sortable-${pileId}-card-${card.id}`,
    disabled,
    data: { pileId, cardId: card.id, card },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      aria-label={cardName(card)}
      className={
        disabled ? "cursor-not-allowed" : "cursor-grab active:cursor-grabbing"
      }
    >
      <Card
        card={card}
        index={cardIndex}
        pileId={pileId}
        isMoveTarget={isMoveTarget}
        dimImmovable={dimImmovable}
      />
    </div>
  );
}

export function Pile({
  pile: givenPile,
  className,
  disabled,
  displayName,
  hideTitle,
  nameAbove = false,
  showDetails,
  isProxyTarget = false,
  allowReorder = false,
  compact = false,
  onToggleCompact,
}: Props) {
  const { setNodeRef, isOver } = useDroppable({
    id: givenPile.id,
    disabled: disabled || isProxyTarget,
  });
  const view = usePresentedView();
  const myPlayerId = useAtomValue(playerIdAtom);
  const podRef = useKeepInView<HTMLDivElement>();
  const gesture = useMoveTargets(
    view && myPlayerId ? { view, seatId: myPlayerId } : null
  );
  const { tapMode: isClickMoveActive, chosen: selectedCard } = gesture;
  const othersHand =
    givenPile.isHand && givenPile.ownerId !== myPlayerId
      ? othersHandCards(givenPile.cards)
      : givenPile.cards;
  const pile =
    othersHand === givenPile.cards
      ? givenPile
      : { ...givenPile, cards: othersHand };
  const tableIntents = useTableIntents();
  // A tap that does nothing shows the pile's count for a moment, as hovering does.
  const [countShownUntil, setCountShownUntil] = useState(0);

  const localSeatId = myPlayerId;
  const isHandPile = pile.isHand;
  const ownerSeat = view?.seats?.find((s) => s.seatId === pile.ownerId);
  const isBot = !ownerSeat || ownerSeat.bot;
  const ownerName =
    (ownerSeat?.name && gameWords(null, ownerSeat.name)) || pile.ownerId;
  const isMine = pile.ownerId === localSeatId;
  const isTurn =
    !!view &&
    !!pile.ownerId &&
    turnSeat(view, localSeatId ?? null) === pile.ownerId;
  // A hand whose player went away fades with their seat pod.
  const ownerAway = isHandPile && !isMine && ownerSeat?.presence === "away";
  const showCompactSummary = compact && isHandPile;
  const showCompactToggle =
    !showCompactSummary && isHandPile && !!onToggleCompact;

  const rawLabel = displayName ?? pile.label;
  // Names from a pile's role start in lower case ("the stock"); a label on
  // the table starts with a capital.
  const labelText = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);

  const count = pile.cards.length;
  const layout = pile.layout ?? "complete";
  const canPlayHand =
    isHandPile &&
    view?.legalIntents?.some(
      (intent) => intent.type === "move" && intent.fromPileId === pile.id
    );
  // A hand laid face up for the viewer, such as Bridge's dummy, dims like
  // their own when they have moves elsewhere.
  const isExposedHand =
    isHandPile && !isMine && count > 0 && pile.cards.every((c) => !c.faceDown);
  const isVerticalHandLayout = isHandPile && layout === "vertical";
  const compactNameSource =
    (isHandPile ? ownerName : labelText) || pile.ownerId || "";
  const compactOwnerLabel = (() => {
    const seatId = typeof pile.ownerId === "string" ? pile.ownerId.trim() : "";
    if (isVerticalHandLayout && /^P\d+$/i.test(seatId)) {
      return seatId.toUpperCase();
    }

    const trimmed = compactNameSource.trim();
    if (!trimmed) return "?";
    const firstToken = trimmed.split(/\s+/)[0] ?? trimmed;
    if (isVerticalHandLayout) {
      const compactToken = firstToken.replace(/[^A-Za-z0-9]/g, "");
      if (compactToken.length > 0 && compactToken.length <= 3) {
        return compactToken.toUpperCase();
      }
      return firstToken.charAt(0).toUpperCase();
    }
    return firstToken;
  })();

  // DYNAMIC CONTAINER SIZING using CSS Calc
  const style: CSSProperties = {
    // Minimum size is always 1 card
    minWidth: "var(--card-width)",
    minHeight: "var(--card-height)",
    position: "relative",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    isolation: "isolate",
  };

  if (showCompactSummary) {
    style.minWidth = "0";
    style.minHeight = "0";
    style.alignItems = "center";
  }

  if (!showCompactSummary) {
    // Adjust container size for fanned piles so they take up space in the grid
    if (layout === "horizontal" && count > 1) {
      // Width = 1 card + (N-1) * fan_offset
      style.minWidth = `calc(var(--card-width) + (${
        count - 1
      } * var(--fan-x)))`;
    }
    if (layout === "complete" && count > 1) {
      // Very slight expansion for complete piles due to offset (0.25px * (count-1))
      style.minWidth = `calc(var(--card-width) + (${count - 1} * 0.25px))`;
      style.minHeight = `calc(var(--card-height) + (${count - 1} * 0.05px))`;
    }
    if (layout === "vertical" && count > 1) {
      style.minHeight = `calc(var(--card-height) + (${
        count - 1
      } * var(--fan-y)))`;
    }
    if (layout === "spread") {
      style.display = "flex";
      style.flexWrap = "wrap";
      style.gap = "4px";
      style.width = "100%";
      style.height = "100%";
      style.alignContent = "flex-start";
      style.justifyContent = "center";
    }
  }

  const isDropTarget = gesture.mayDropOn(pile.id);
  // While no card is on its way, a pile on the table you may take a card from
  // is ringed as a target is; a hand's own cards show it instead.
  const isTakeSource =
    !isHandPile &&
    !gesture.card &&
    count > 0 &&
    !!view?.legalIntents?.some(
      (intent) => intent.type === "move" && intent.fromPileId === pile.id
    );

  const showCountBriefly = () => {
    const until = Date.now() + 1800;
    setCountShownUntil(until);
    window.setTimeout(
      () => setCountShownUntil((shown) => (shown === until ? 0 : shown)),
      1800
    );
  };

  const handlePileClick = (e: React.MouseEvent) => {
    if (disabled || !selectedCard || !isDropTarget) {
      showCountBriefly();
      return;
    }
    e.stopPropagation();
    gesture.playTo(pile.id);
  };

  return (
    <div
      className={`pile-frame flex flex-col items-center justify-start group relative ${
        showCompactSummary ? "pb-0" : "pb-5"
      }`}
      data-my-hand={isHandPile && isMine ? "" : undefined}
      data-playable-hand={canPlayHand ? layout : undefined}
    >
      {/* Label with owner hint and optional sort selector */}
      {/* A pile with cards needs no title, as at a real table; an empty place
          names itself inside its outline. Hands show their seat's pod. */}
      {!hideTitle && !showCompactSummary && isHandPile && (
        // Out of the flow, so a hand lines up with the piles beside it. Your
        // own pod sits above the cards; the others hang below, away from the
        // screen's top edge.
        <div
          ref={podRef}
          data-pile-pod
          data-side-hand={isVerticalHandLayout || undefined}
          className={`absolute left-1/2 z-[var(--layer-table-label)] flex w-max max-w-[16rem] -translate-x-1/2 items-center justify-center gap-2 ${
            isMine ? "bottom-full mb-1" : "top-full -mt-5"
          }`}
        >
          <div className="flex items-center justify-center gap-2 text-[11px] tracking-wide text-ink-muted font-semibold leading-none transition-opacity duration-200 opacity-100">
            {ownerName && (
              <span className="inline-flex max-w-full items-center justify-center gap-1">
                <SeatPod
                  seatId={pile.ownerId ?? ""}
                  name={ownerName}
                  isMine={isMine}
                  isBot={isBot}
                  isTurn={isTurn}
                  cardCount={count}
                  status={ownerSeat?.status}
                  role={ownerSeat?.role}
                  calls={ownerSeat?.calls}
                  holder={ownerSeat?.ownerLabel}
                  presence={ownerSeat?.presence}
                />
                {showCompactToggle && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleCompact?.();
                    }}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-surface-3 bg-surface-2 text-ink-muted transition-colors hover:text-ink cursor-pointer"
                    title={t("Minimize")}
                    aria-label={t("Minimize {name}'s hand", {
                      name: ownerName,
                    })}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={2}
                      stroke="currentColor"
                      className="h-3 w-3"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M19.5 8.25l-7.5 7.5-7.5-7.5"
                      />
                    </svg>
                  </button>
                )}
              </span>
            )}
          </div>
        </div>
      )}

      <div
        ref={setNodeRef}
        style={style}
        data-testid={`pile:${pile.id}`}
        data-owner-away={ownerAway || undefined}
        className={`
           pile-cards rounded-lg
           ${isDropTarget && !isProxyTarget ? "cursor-pointer" : ""}
           ${className ?? ""}
         `}
        onClick={showCompactSummary ? undefined : handlePileClick}
        title={
          !isHandPile && labelText
            ? count === 1
              ? t("{pile} · 1 card", { pile: labelText })
              : t("{pile} · {n} cards", { pile: labelText, n: count })
            : undefined
        }
        data-droptarget={isDropTarget ? "true" : undefined}
      >
        {((isDropTarget && !isProxyTarget) || isTakeSource) && (
          <MoveTargetRing over={isOver} className="rounded-lg z-50" />
        )}
        {showCompactSummary ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCompact?.();
            }}
            className={`inline-flex border border-surface-3 bg-surface-2 text-ink cursor-pointer ${isTurn ? "ring-2 ring-primary" : ""} ${
              isVerticalHandLayout
                ? "flex-col items-center justify-center rounded-lg px-1.5 py-2 min-w-8 min-h-16 gap-1"
                : "items-center gap-2 rounded-full px-3 py-1 text-[11px] font-semibold"
            }`}
            aria-label={t("Expand {name}'s hand", { name: ownerName ?? "" })}
          >
            {isVerticalHandLayout ? (
              <>
                <span className="text-[9px] font-bold uppercase tracking-wider leading-none">
                  {compactOwnerLabel}
                </span>
                <span className="font-mono text-[11px] text-ink-muted leading-none">
                  {count}
                </span>
              </>
            ) : (
              <>
                <span>{compactOwnerLabel}</span>
                <span className="font-mono text-ink-muted">{count}</span>
                <span className="text-ink-muted">cards</span>
              </>
            )}
          </button>
        ) : (
          <>
            {/* Placeholder for empty pile */}
            {count === 0 && (
              <div
                className="pile-empty-placeholder border-2 border-dashed border-ink-muted/20 rounded-lg flex items-center justify-center"
                data-keep-label={hideTitle ? "true" : undefined}
                style={{
                  width: "var(--card-width)",
                  height: "var(--card-height)",
                  boxSizing: "border-box",
                }}
              >
                <span className="pile-empty-label text-[10px] text-ink-muted/30 font-black uppercase tracking-tighter">
                  {labelText}
                </span>
              </div>
            )}

            {(() => {
              const isSortableEnabled =
                allowReorder && !isClickMoveActive && layout === "horizontal";
              const sortableIds = pile.cards.map(
                (card) => `sortable-${pile.id}-card-${card.id}`
              );

              const cardElements = pile.cards.map((card, index) => {
                const movable =
                  !!view &&
                  !!myPlayerId &&
                  tableIntents.canMoveCard(
                    { view, seatId: myPlayerId },
                    pile.id,
                    card.id
                  );
                const dragDisabled =
                  !!disabled || !movable || isClickMoveActive;
                const isTopCard = index === pile.cards.length - 1;

                const cardStyle: CSSProperties & { "--fan-position"?: number } =
                  {
                    position: "absolute",
                    top: 0,
                    left: 0,
                  };

                if (layout === "horizontal") {
                  cardStyle.left = `calc(${index} * var(--fan-x))`;
                  if (isHandPile && isMine && count > 1) {
                    cardStyle["--fan-position"] = (2 * index) / (count - 1) - 1;
                  }
                } else if (layout === "vertical") {
                  cardStyle.top = `calc(${index} * var(--fan-y))`;
                } else if (layout === "complete") {
                  // Apply a very slight realistic stack offset
                  cardStyle.left = `calc(${index} * 0.25px)`;
                  cardStyle.top = `calc(${index} * -0.05px)`; // slightly offset downwards for perspective
                } else if (layout === "spread") {
                  cardStyle.position = "relative";
                  cardStyle.top = "auto";
                  cardStyle.left = "auto";
                }

                const CardComponent = isSortableEnabled
                  ? SortableCard
                  : DraggableCard;

                const isCardSelected =
                  isClickMoveActive &&
                  selectedCard?.cardId === card.id &&
                  selectedCard?.fromPileId === pile.id;
                const canReorderInClickMode =
                  allowReorder && isCardSelected && pile.cards.length > 1;
                const canMoveLeft = canReorderInClickMode && index > 0;
                const canMoveRight =
                  canReorderInClickMode && index < pile.cards.length - 1;

                return (
                  <div
                    key={card.id}
                    style={cardStyle}
                    data-testid={isTopCard ? `pile-top:${pile.id}` : undefined}
                    data-topcard={isTopCard ? "true" : undefined}
                  >
                    <CardComponent
                      card={card}
                      cardIndex={index}
                      pileId={pile.id}
                      disabled={dragDisabled}
                      isMoveTarget={isDropTarget}
                      dimImmovable={
                        isHandPile && (isMine || canPlayHand || isExposedHand)
                      }
                    />
                    {canReorderInClickMode && (
                      <div
                        className={`absolute z-[200] pointer-events-auto ${
                          layout === "vertical"
                            ? "-left-8 top-1/2 -translate-y-1/2 flex flex-col gap-1"
                            : "-bottom-8 left-1/2 -translate-x-1/2 flex gap-1"
                        }`}
                      >
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (canMoveLeft && view && myPlayerId) {
                              tableIntents.reorderCard(
                                {
                                  view,
                                  seatId: myPlayerId,
                                },
                                {
                                  pileId: pile.id,
                                  cardId: card.id,
                                  fromIndex: index,
                                  toIndex: index - 1,
                                }
                              );
                              gesture.clear();
                            }
                          }}
                          disabled={!canMoveLeft}
                          className="px-2 py-1 rounded bg-action-surface text-action-ink text-xs font-bold shadow-lg hover:bg-action-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                          title={
                            layout === "vertical"
                              ? t("Move up")
                              : t("Move left")
                          }
                        >
                          {layout === "vertical" ? "↑" : "←"}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (canMoveRight && view && myPlayerId) {
                              tableIntents.reorderCard(
                                {
                                  view,
                                  seatId: myPlayerId,
                                },
                                {
                                  pileId: pile.id,
                                  cardId: card.id,
                                  fromIndex: index,
                                  toIndex: index + 1,
                                }
                              );
                              gesture.clear();
                            }
                          }}
                          disabled={!canMoveRight}
                          className="px-2 py-1 rounded bg-action-surface text-action-ink text-xs font-bold shadow-lg hover:bg-action-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                          title={
                            layout === "vertical"
                              ? t("Move down")
                              : t("Move right")
                          }
                        >
                          {layout === "vertical" ? "↓" : "→"}
                        </button>
                      </div>
                    )}
                  </div>
                );
              });

              if (isSortableEnabled) {
                return (
                  <SortableContext
                    items={sortableIds}
                    strategy={horizontalListSortingStrategy}
                  >
                    {cardElements}
                  </SortableContext>
                );
              }

              return cardElements;
            })()}
          </>
        )}
      </div>

      {nameAbove &&
        !hideTitle &&
        count > 0 &&
        !isHandPile &&
        !pile.caption &&
        labelText && (
          <div className="pile-name" data-testid={`pile-name:${pile.id}`}>
            {labelText}
          </div>
        )}

      {!showCompactSummary && count > 0 && !isHandPile && pile.caption && (
        <div className="pile-caption" data-testid={`pile-caption:${pile.id}`}>
          <SuitText text={say(pile.caption)} />
        </div>
      )}

      {!showCompactSummary &&
        count > 0 &&
        (count > 1 || showDetails) &&
        !isHandPile &&
        pile.role !== "won" &&
        !(
          isClickMoveActive &&
          selectedCard?.fromPileId === pile.id &&
          pile.cards.length > 1
        ) && (
          // The count sits on the pile's corner like a counter; piles the
          // game marks as worth counting keep it, the others show it on
          // hover or after a tap. Won cards are counted on the seat's pod.
          <div
            data-testid={`pile-count:${pile.id}`}
            aria-hidden
            className={`pile-count ${
              showDetails || countShownUntil > 0 ? "is-shown" : ""
            }`}
          >
            {count}
          </div>
        )}
    </div>
  );
}
