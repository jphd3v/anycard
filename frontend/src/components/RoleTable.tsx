import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useAtomValue } from "jotai";
import type {
  GameLayout,
  GameView,
  PileLayout,
  SeatView,
} from "../../../shared/schemas";
import { arrangeByRole } from "../table/roleArrangement";
import type { ArrangedSeat } from "../table/roleArrangement";
import {
  FAN_Y,
  MIDDLE_COLUMN_GAP,
  MIDDLE_ROW_GAP,
  MIN_LAID,
  MIN_MIDDLE_ROW,
  roleTableSizes,
} from "../table/roleTableSizes";
import { pileLayoutOf } from "../table/resolvePile";
import { useMiddleRoom, type MiddleRoomSource } from "../hooks/useMiddleRoom";
import { gameWords, say, seatName } from "../i18n/gameText";
import { MoveTargetRing } from "./MoveTargetRing";
import { SeatPod } from "./SeatPod";
import { teamCaption as teamCaptionOf } from "../table/teamCaption";
import { turnSeat } from "../table/turnSeat";
import { useMiddleTarget } from "../table/useMiddleTarget";
import {
  inSeatGrid,
  outOfSightPiles,
  planMiddle,
  type MiddleItem,
} from "../table/roleTablePlan";
import { useReportTableFacts } from "../presenter/tableLink";
import { describeLifecycle } from "../../../shared/lifecycle";
import { actionsPanelHeightAtom } from "../state";

type PileOptions = {
  hideTitle?: boolean;
  layout?: PileLayout;
  nameAbove?: boolean;
};

type Props = {
  view: GameView;
  dealView?: GameView | null;
  /** No card is moving or waiting to move. */
  tableSettled?: boolean;
  /** The game's layout, which places the seats around the table. */
  layout: GameLayout | null;
  viewerSeatId: string;
  /** Piles the game's layout puts on the table. */
  onTable: ReadonlySet<string>;
  /** Width over height of the card faces in the chosen deck. */
  cardAspect: number;
  renderPile: (pileId: string, options?: PileOptions) => ReactNode;
};

/** A side seat's name over its cards, with its part in the deal. */
const seatCaption = (seat: SeatView | undefined, seatId: string) =>
  [seatName(seat ? [seat] : [], seatId), say(seat?.role)]
    .filter(Boolean)
    .join(" · ");

const px = (value: number) => `${Math.round(value)}px`;
/** Room the laid cards give up at a time, to a middle squeezed too small or
 *  to rows of their own that do not all show. */
const LAID_SHRINK_STEP = 8;
/** How long the middle's measure must hold before the laid cards shrink. */
const LAID_SETTLE_MS = 400;
/** Space between the middle's cards and a panel open under them. */
const PANEL_GAP = 8;

function SeatTarget({
  view,
  viewerSeatId,
  seat,
  children,
}: {
  view: GameView;
  viewerSeatId: string;
  seat: ArrangedSeat;
  children: ReactNode;
}) {
  const target = useMiddleTarget(
    view,
    viewerSeatId,
    !seat.handFaceUp && seat.handPileId ? [seat.handPileId] : [],
    `seat-target:${seat.seatId}`
  );
  return (
    <div
      ref={target.setNodeRef}
      className="role-table-pod"
      onClick={target.onClick}
      data-seat-target={target.target ? seat.seatId : undefined}
    >
      {children}
      {target.target && (
        <MoveTargetRing
          over={target.isOver}
          className="rounded-full z-[var(--layer-zone-ring)]"
        />
      )}
    </div>
  );
}

/**
 * The table on a small screen, arranged by pile role: the other players at
 * their edges of the table, what is in play in the middle, and the viewer's
 * own cards at the bottom, each area with its own card size. A seat at the
 * side has no room for cards in front of it, so its face-up cards show in
 * the band at the top under its name; a seat with cards of its own on the
 * table is one box there, its pod over its cards.
 */
export function RoleTable({
  view,
  dealView,
  tableSettled = true,
  layout,
  viewerSeatId,
  onTable,
  cardAspect,
  renderPile,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const middleRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  // The middle's width and the ring's height are set by the areas around
  // them, never by the middle's cards, so sizing the cards to them is stable.
  const [middleBox, setMiddleBox] = useState({ width: 0, height: 0 });
  // The widest each side column has been in this deal at this table width. A seat's
  // caption (cards, tricks, bid) changes width as the game goes on; the
  // columns only widen, so the middle between them does not shift.
  const [sideRoom, setSideRoom] = useState({ left: 0, right: 0 });
  // How much the laid cards have given up to a middle squeezed below a
  // readable size. It only grows while the table keeps its size and its laid
  // cards (melds grow in a deal), so the two areas never trade room back and
  // forth; a new size or a cleared table starts again from full size. Each
  // step waits for the middle's measure to settle, as piles ease into their
  // size, and for the middle to be measured again after the step
  // (`measured`): sizes caught mid-transition would shrink the laid cards
  // all the way.
  const [laidShrink, setLaidShrink] = useState<{
    table: string;
    cards: number;
    px: number;
    measured: { width: number; height: number } | null;
  }>({ table: "", cards: 0, px: 0, measured: null });
  const hasDealt = describeLifecycle(view).hasDealt;
  useLayoutEffect(() => {
    const el = ref.current;
    const ring = ringRef.current;
    const middle = middleRef.current;
    if (!el || !ring || !middle) return;
    let roomFor = el.clientWidth;
    // Size the hand before the first ResizeObserver pass reserves the
    // space above it for the bidding panel.
    setBox({ width: roomFor, height: el.clientHeight });
    const held = { left: 0, right: 0 };
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== roomFor) {
        roomFor = el.clientWidth;
        held.left = 0;
        held.right = 0;
      }
      for (const edge of ["left", "right"] as const) {
        const side = ring.querySelector(`:scope > .role-table-side.is-${edge}`);
        const content = Math.max(
          0,
          ...[...(side?.querySelectorAll(".role-table-pod") ?? [])].map(
            (c) => c.getBoundingClientRect().width
          )
        );
        held[edge] = Math.max(held[edge], Math.ceil(content));
      }
      setSideRoom((prev) =>
        prev.left === held.left && prev.right === held.right
          ? prev
          : { ...held }
      );
      setBox({ width: el.clientWidth, height: el.clientHeight });
    });
    for (const target of [el, ring, middle]) observer.observe(target);
    return () => observer.disconnect();
  }, [hasDealt]);

  // A panel over the table (the actions) sits in the middle's room, between
  // the seats and above the hand: as wide as the middle, as tall as the ring.
  const middleRoom = useMemo<MiddleRoomSource>(
    () => ({
      observe: () =>
        [ref.current, ringRef.current, middleRef.current].filter(
          (target): target is HTMLDivElement => target !== null
        ),
      measure: () => {
        const middle = middleRef.current;
        const ring = ringRef.current;
        if (!middle || !ring) return null;
        const across = middle.getBoundingClientRect();
        const down = ring.getBoundingClientRect();
        // The piles and their labels need the same first measurement as
        // the panel, before the table paints.
        setMiddleBox({ width: middle.clientWidth, height: ring.clientHeight });
        return {
          left: across.left,
          top: down.top,
          width: across.width,
          height: down.height,
        };
      },
    }),
    []
  );
  const tableKey = `${box.width}x${box.height}`;
  useMiddleRoom(ref, middleRoom, `${tableKey}:${hasDealt}`);

  const arrangement = useMemo(
    () => arrangeByRole(view, viewerSeatId, onTable, layout),
    [view, viewerSeatId, onTable, layout]
  );
  // The presenter animates cards to these piles only if it knows they are
  // drawn: won piles the layout leaves off the table.
  // The presenter must know which piles are kept out of sight at a seat:
  // their cards travel there rather than to the header, and those staying
  // in them are not animated (an animated card escapes the clipping).
  const { outOfSight, offLayout } = outOfSightPiles(arrangement, onTable);
  useReportTableFacts(offLayout, outOfSight);
  const seatById = new Map((view.seats ?? []).map((s) => [s.seatId, s]));
  const handCount = arrangement.mine?.cardCount ?? 0;
  const exposedCount = Math.max(
    0,
    ...arrangement.others
      .filter((seat) => seat.handFaceUp && seat.handPileId)
      .map((seat) => seat.cardCount)
  );
  // The middle's piles, laid out by the plan (table/roleTablePlan.ts).
  const middlePiles = arrangement.middle.flatMap((id): MiddleItem[] => {
    const pile = view.piles.find((p) => p.id === id);
    return pile
      ? [
          {
            id,
            count: pile.cards.length,
            layout: pileLayoutOf(pile, layout?.pileStyles?.[id]),
            // Cards in play in a row (a trick) keep room for a card from
            // every seat, so the row and the piles beside it do not shift
            // as cards come and go.
            reserved:
              pile.role === "play" &&
              pileLayoutOf(pile, layout?.pileStyles?.[id]) === "horizontal"
                ? Math.max(pile.cards.length, view.seats?.length ?? 0)
                : null,
          },
        ]
      : [];
  });
  const gridPlace = (id: string) =>
    layout?.zones.find((zone) => zone.pileGrid?.[id])?.pileGrid?.[id];
  const upright = box.height > box.width;
  const seatGrid = (ids: readonly string[]): CSSProperties | undefined =>
    inSeatGrid(ids, upright, gridPlace)
      ? {
          display: "grid",
          gridAutoColumns: "max-content",
          justifyContent: "center",
          alignItems: "center",
        }
      : undefined;
  const seatGridPlace = (
    ids: readonly string[],
    id: string
  ): CSSProperties | undefined => {
    const place = gridPlace(id);
    return inSeatGrid(ids, upright, gridPlace) && place
      ? {
          gridRow: `${place.row + 1} / span ${place.rowspan ?? 1}`,
          gridColumn: `${place.col + 1} / span ${place.colspan ?? 1}`,
        }
      : undefined;
  };
  const {
    sideStacks,
    asideStacks,
    rows: middleRows,
    order: middleOrder,
    rowStarts,
    keepRows,
  } = planMiddle(middlePiles, upright, gridPlace);
  // On a table wider than tall, cards in play beside one stack keep the
  // stack's room at their right too, so they stay centred in the row.
  const padBeside = !upright && sideStacks.length === 1;
  const splitMiddle = middleRows.length > 1;
  const laidCards = [arrangement.mine, ...arrangement.others]
    .flatMap((seat) => seat?.pileIds ?? [])
    .reduce(
      (sum, id) =>
        sum + (view.piles.find((pile) => pile.id === id)?.cards.length ?? 0),
      0
    );
  const shrink =
    laidShrink.table === tableKey && laidCards >= laidShrink.cards
      ? laidShrink.px
      : 0;
  // The open actions sit at the bottom of the middle's room (index.css), and
  // the middle's cards above them; empty places may lie under them.
  const actionsHeight = useAtomValue(actionsPanelHeightAtom);
  const panelHeight = middlePiles.some((pile) => pile.count > 0)
    ? actionsHeight
    : 0;
  // A lone stack fits beside the top seat when the bids need the full middle.
  const cornerStack =
    view.actions?.keypad &&
    panelHeight > 0 &&
    middleBox.height - panelHeight < MIN_MIDDLE_ROW + PANEL_GAP &&
    sideStacks.length === 1 &&
    middlePiles.every((p) => p.id === sideStacks[0].id || !p.count)
      ? sideStacks[0]
      : null;
  const sizes = roleTableSizes({
    width: box.width,
    height: box.height,
    cardAspect,
    handCount,
    exposedCount,
    // On its side the phone fits the turn bar to the right of the hand
    // and the player's name to the left.
    handBeside: !upright ? box.width * 0.28 : 0,
    middle: middleBox.width
      ? {
          ...middleBox,
          piles: middleOrder.map((pile, i) => ({
            count: pile.reserved ?? pile.count,
            layout: pile.layout,
            breakBefore: rowStarts.has(i),
            keepsRow: keepRows,
            ...(asideStacks.length > 0 && pile.layout === "spread"
              ? { asideStacks: asideStacks.length }
              : {}),
            ...(padBeside && !sideStacks.includes(pile)
              ? { besideStacks: 1 }
              : {}),
          })),
          panel: panelHeight > 0 ? panelHeight + PANEL_GAP : 0,
        }
      : undefined,
    laidShrink: shrink,
  });
  // A middle squeezed by the panel gets its room back when the panel closes.
  const giveMiddleRoom =
    sizes.middleCramped &&
    panelHeight === 0 &&
    sizes.laid.height > MIN_LAID &&
    laidShrink.measured !== middleBox;
  useEffect(() => {
    if (!giveMiddleRoom) return;
    const settled = setTimeout(
      () =>
        setLaidShrink({
          table: tableKey,
          cards: laidCards,
          px: shrink + LAID_SHRINK_STEP,
          measured: middleBox,
        }),
      LAID_SETTLE_MS
    );
    return () => clearTimeout(settled);
  }, [giveMiddleRoom, tableKey, laidCards, shrink, middleBox]);
  // Laid cards wrapped onto more rows than their area holds would scroll out
  // of sight: they give up size the same way until every row shows. Only
  // once no card moves: a row overflows for a moment while cards land.
  const laidCanShrink = sizes.laid.height > MIN_LAID;
  useEffect(() => {
    if (!laidCanShrink || !tableSettled) return;
    const settled = setTimeout(() => {
      const overflows = [
        ...(ref.current?.querySelectorAll(".role-table-laid") ?? []),
      ].some((laid) => laid.scrollHeight > laid.clientHeight + 1);
      if (!overflows) return;
      setLaidShrink((prev) => ({
        ...prev,
        table: tableKey,
        cards: laidCards,
        px: shrink + LAID_SHRINK_STEP,
      }));
    }, LAID_SETTLE_MS);
    return () => clearTimeout(settled);
  }, [laidCanShrink, tableSettled, tableKey, laidCards, shrink]);

  const area = (size: { height: number; fan: number }): CSSProperties =>
    ({
      "--card-height": px(size.height),
      "--card-width": px(size.height * cardAspect),
      "--fan-x": px(size.fan),
      "--fan-y": px(size.height * FAN_Y),
    }) as CSSProperties;

  const middleTarget = useMiddleTarget(view, viewerSeatId, arrangement.middle);
  const turn = turnSeat(view, viewerSeatId);
  const pod = (seatId: string) => {
    const seat = seatById.get(seatId);
    const arranged =
      seatId === viewerSeatId
        ? arrangement.mine
        : arrangement.others.find((s) => s.seatId === seatId);
    return (
      <SeatPod
        seatId={seatId}
        name={gameWords(null, seat?.name ?? seatId)}
        holder={seat?.ownerLabel}
        presence={seat?.presence}
        isMine={seatId === viewerSeatId}
        isBot={!!seat && seat.bot}
        isTurn={turn === seatId}
        cardCount={arranged?.cardCount ?? 0}
        status={seat?.status}
        role={seat?.role}
        calls={seat?.calls}
        calloutSide={
          seatId === viewerSeatId
            ? "above"
            : arranged?.edge === "top"
              ? "below"
              : undefined
        }
      />
    );
  };

  const hasCards = (seat: ArrangedSeat) =>
    (seat.handFaceUp && !!seat.handPileId) || seat.pileIds.length > 0;

  /**
   * The partners' names over cards a team shares, as a team's laid cards:
   * "West & East", or "You & North" over the viewer's own team's. Null for
   * cards no team shares.
   */
  const teamCaption = (pileIds: readonly string[]) =>
    teamCaptionOf(view.piles, pileIds, view.seats ?? [], viewerSeatId);

  /** The pile laid over `id`, card on card, when it is on the table. */
  const overOf = (id: string) =>
    Object.entries(layout?.pileStyles ?? {}).find(
      ([other, style]) => style.over === id && onTable.has(other)
    )?.[0];
  /**
   * A seat's piles: one laid over another (face-up cards on face-down ones)
   * drawn as one stack of places with it, the rest each on its own.
   */
  const seatPiles = (ids: readonly string[]) =>
    ids
      .filter((id) => {
        const under = layout?.pileStyles?.[id]?.over;
        return !under || !ids.includes(under);
      })
      .map((id) => {
        const over = overOf(id);
        const dealCount = over
          ? Math.max(
              0,
              ...[id, over].map(
                (pileId) =>
                  dealView?.piles.find((pile) => pile.id === pileId)?.cards
                    .length ?? 0
              )
            )
          : 0;
        return (
          <div key={id} style={seatGridPlace(ids, id)}>
            {over ? (
              <div
                className="role-table-stack"
                data-testid={`stack:${id}`}
                style={
                  dealCount > 1
                    ? {
                        minWidth: `calc(var(--card-width) + ${
                          dealCount - 1
                        } * var(--fan-x))`,
                      }
                    : undefined
                }
              >
                {renderPile(id, { hideTitle: true, layout: "horizontal" })}
                <div className="role-table-over">
                  {renderPile(over, { hideTitle: true, layout: "horizontal" })}
                </div>
              </div>
            ) : (
              renderPile(id, { hideTitle: true })
            )}
          </div>
        );
      });

  /** A seat's face-up hand and the cards laid in front of it. */
  const cards = (seat: ArrangedSeat) => (
    <>
      {seat.edge === "top" && teamCaption(seat.pileIds) && (
        <div className="role-table-caption">{teamCaption(seat.pileIds)}</div>
      )}
      {seat.handFaceUp && seat.handPileId && (
        <div className="role-table-piles" style={area(sizes.exposed)}>
          {renderPile(seat.handPileId, {
            hideTitle: true,
            layout: "horizontal",
          })}
        </div>
      )}
      {seat.pileIds.length > 0 && (
        <div className="role-table-piles" style={seatGrid(seat.pileIds)}>
          {seatPiles(seat.pileIds)}
        </div>
      )}
    </>
  );

  /** The seat's pod, with its hidden and won cards kept out of sight there. */
  const seatPod = (seat: ArrangedSeat) => (
    <SeatTarget view={view} viewerSeatId={viewerSeatId} seat={seat}>
      {pod(seat.seatId)}
      {!seat.handFaceUp && seat.handPileId && (
        <div className="role-table-hidden-hand" aria-hidden>
          {renderPile(seat.handPileId, { hideTitle: true })}
        </div>
      )}
      {seat.wonPileIds.map((id) => (
        <div key={id} className="role-table-hidden-hand" aria-hidden>
          {renderPile(id, { hideTitle: true })}
        </div>
      ))}
    </SeatTarget>
  );

  /** A pile of the middle, at its place in the sized order. */
  const middleItem = (id: string, i: number) => {
    const fit = sizes.middlePiles[i];
    // Cards spread over the table take the middle's width and, upright,
    // room for two rows, so the table and the piles beside it (Kasino's
    // capture place) stay put as cards come and go.
    const spread = middleOrder[i]?.layout === "spread";
    const aside = asideStacks.length > 0;
    const beside = !upright && sideStacks.length > 0;
    const style = {
      ...(fit ? { "--fan-x": px(fit.fan) } : {}),
      ...(beside
        ? sideStacks.includes(middleOrder[i])
          ? { flex: "none" }
          : {
              flex: spread ? "1 1 0" : "0 1 auto",
              minWidth: 0,
              display: "flex",
              justifyContent: "center",
              ...(padBeside
                ? {
                    paddingRight:
                      "calc(var(--card-width) + var(--middle-column-gap))",
                  }
                : {}),
            }
        : {}),
      ...(aside
        ? asideStacks.includes(middleOrder[i])
          ? {}
          : {
              gridArea: "1 / 1",
              alignSelf: "center",
              minWidth: 0,
              minHeight: "var(--card-height)",
              justifyContent: "center",
              paddingLeft: "calc(var(--card-width) + var(--middle-column-gap))",
              // A fan needs the width: it centres in what the places leave.
              ...(spread
                ? {
                    paddingRight:
                      "calc(var(--card-width) + var(--middle-column-gap))",
                  }
                : {}),
              display: "flex",
            }
        : spread
          ? upright
            ? {
                flex: "1 1 100%",
                minWidth: 0,
                minHeight: "calc(2 * var(--card-height) + 28px)",
                display: "flex",
              }
            : beside
              ? {}
              : {
                  flex: "1 1 0",
                  minWidth: 0,
                  display: "flex",
                  justifyContent: "center",
                }
          : {}),
    } as CSSProperties;
    const reserved = middleOrder[i]?.reserved;
    const pile = renderPile(id, {
      // Without the room kept for them, names would run into the seats above.
      nameAbove: sizes.middleTitle > 0,
    });
    return fit?.scroll ? (
      <ScrollingRow
        key={id}
        style={style}
        count={view.piles.find((p) => p.id === id)?.cards.length ?? 0}
      >
        {pile}
      </ScrollingRow>
    ) : (
      <div key={id} style={style}>
        {reserved ? (
          <div
            style={{
              display: "flex",
              minWidth: `calc(var(--card-width) + ${
                reserved - 1
              } * var(--fan-x))`,
            }}
          >
            {pile}
          </div>
        ) : (
          pile
        )}
      </div>
    );
  };

  // A seat with cards of its own on the table (not a team's) is one box:
  // its pod over its cards. One at a side joins the band at the top, so
  // its cards are not apart from it and the middle keeps the width.
  const boxed = (seat: ArrangedSeat) =>
    seat.pileIds.some(
      (id) => view.piles.find((pile) => pile.id === id)?.ownerId === seat.seatId
    );
  const side = (edge: "left" | "right") =>
    arrangement.others.filter((seat) => seat.edge === edge && !boxed(seat));
  const top = [
    ...arrangement.others.filter((s) => s.edge === "left" && boxed(s)),
    ...arrangement.others.filter((s) => s.edge === "top"),
    ...arrangement.others.filter((s) => s.edge === "right" && boxed(s)),
  ];
  const sides = [...side("left"), ...side("right")];
  // Sideways, a team's shared cards stand level with your own team's, the left
  // seat's at the left, so the table is even and the band keeps its room.
  // They do so before your team has laid any.
  const beside =
    box.width > box.height &&
    view.piles.some(
      (pile) =>
        (pile.team?.length ?? 0) > 1 && pile.team?.includes(viewerSeatId)
    )
      ? sides.filter((seat) => hasCards(seat) && teamCaption(seat.pileIds))
      : [];
  const sideCaptioned = (seat: ArrangedSeat) => (
    <>
      <div className="role-table-caption">
        {teamCaption(seat.pileIds) ??
          seatCaption(seatById.get(seat.seatId), seat.seatId)}
      </div>
      {cards(seat)}
    </>
  );

  return (
    <div
      ref={ref}
      className="role-table"
      data-testid="role-table"
      style={
        {
          "--middle-row-gap": px(MIDDLE_ROW_GAP),
          "--middle-column-gap": px(MIDDLE_COLUMN_GAP),
        } as CSSProperties
      }
      // Until the table knows its size it lays out as if it had none.
      data-measured={box.width > 0 || undefined}
    >
      <div className="role-table-others" style={area(sizes.others)}>
        {top.map((seat) => (
          <div
            key={seat.seatId}
            className={`role-table-seat${boxed(seat) ? " is-boxed" : ""}`}
            // On a phone on its side the band's cards are kept small for
            // the middle's height; a box's are as large as your own on the
            // table, as the band has the width for them. Upright, so is one
            // alone in the band.
            style={
              boxed(seat) && (box.width > box.height || top.length === 1)
                ? area(sizes.laid)
                : undefined
            }
          >
            {seatPod(seat)}
            {cards(seat)}
          </div>
        ))}
        {sides
          .filter((seat) => hasCards(seat) && !beside.includes(seat))
          .map((seat) => (
            <div
              key={seat.seatId}
              className={`role-table-seat is-from-side is-from-${seat.edge}`}
              aria-label={gameWords(
                null,
                seatById.get(seat.seatId)?.name ?? seat.seatId
              )}
            >
              {sideCaptioned(seat)}
            </div>
          ))}
      </div>

      <div
        ref={ringRef}
        className="role-table-ring"
        style={
          sideRoom.left || sideRoom.right
            ? {
                gridTemplateColumns: `minmax(${sideRoom.left}px, max-content) minmax(0, 1fr) minmax(${sideRoom.right}px, max-content)`,
              }
            : undefined
        }
      >
        {(["left", "right"] as const).map((edge) => (
          <div
            key={edge}
            className={`role-table-side is-${edge}`}
            style={area(sizes.others)}
          >
            {side(edge).map((seat) => (
              <div key={seat.seatId} className="role-table-seat">
                {seatPod(seat)}
              </div>
            ))}
          </div>
        ))}
        <div
          ref={(el) => {
            middleRef.current = el;
            middleTarget.setNodeRef(el);
          }}
          onClick={middleTarget.onClick}
          className={`role-table-middle${splitMiddle ? " is-split" : ""}`}
          style={{
            ...area(sizes.middle),
            paddingTop: sizes.middleTitle,
            paddingBottom: sizes.middleBelow,
          }}
        >
          {cornerStack ? (
            <div className="absolute top-2 right-5">
              {renderPile(cornerStack.id, { nameAbove: false })}
            </div>
          ) : asideStacks.length > 0 ? (
            <div className="role-table-middle-row is-aside">
              <div className="role-table-aside-stacks">
                {middleOrder
                  .slice(0, asideStacks.length)
                  .map((pile, i) => middleItem(pile.id, i))}
              </div>
              {middleOrder
                .slice(asideStacks.length)
                .map((pile, i) => middleItem(pile.id, i + asideStacks.length))}
            </div>
          ) : splitMiddle ? (
            middleRows.map((row, r) => {
              const first = middleOrder.indexOf(row[0]);
              return (
                <div key={r} className="role-table-middle-row">
                  {row.map((pile, i) => middleItem(pile.id, first + i))}
                </div>
              );
            })
          ) : (
            middleOrder.map((pile, i) => middleItem(pile.id, i))
          )}
        </div>
      </div>

      <div
        className={`role-table-mine${
          arrangement.mine && boxed(arrangement.mine) ? " is-boxed" : ""
        }`}
      >
        {(beside.length > 0 ||
          (arrangement.mine && arrangement.mine.pileIds.length > 0)) && (
          <div className="role-table-shared">
            {beside
              .filter((seat) => seat.edge === "left")
              .map((seat) => (
                <div
                  key={seat.seatId}
                  className="role-table-seat"
                  style={area(sizes.laid)}
                  aria-label={gameWords(
                    null,
                    seatById.get(seat.seatId)?.name ?? seat.seatId
                  )}
                >
                  {sideCaptioned(seat)}
                </div>
              ))}
            {arrangement.mine && arrangement.mine.pileIds.length > 0 && (
              <div
                className="role-table-laid"
                style={{
                  ...area(sizes.laid),
                  ...seatGrid(arrangement.mine.pileIds),
                }}
              >
                {teamCaption(arrangement.mine.pileIds) && (
                  <div className="role-table-caption role-table-laid-caption">
                    {teamCaption(arrangement.mine.pileIds)}
                  </div>
                )}
                {seatPiles(arrangement.mine.pileIds)}
              </div>
            )}
            {beside
              .filter((seat) => seat.edge === "right")
              .map((seat) => (
                <div
                  key={seat.seatId}
                  className="role-table-seat"
                  style={area(sizes.laid)}
                  aria-label={gameWords(
                    null,
                    seatById.get(seat.seatId)?.name ?? seat.seatId
                  )}
                >
                  {sideCaptioned(seat)}
                </div>
              ))}
          </div>
        )}

        {arrangement.mine && (
          <div
            className="role-table-hand"
            // An empty place kept for your hand is as large as the card that
            // will fill it, so the table does not shift when it comes.
            style={area(
              handCount > 0 || arrangement.mine.handPileId
                ? sizes.hand
                : sizes.laid
            )}
          >
            {/* Your pod, with the cards you win kept out of sight in it, so
              they travel to you; then the hand along the bottom edge,
              whichever way the game's layout fans it beside the table. */}
            <div className="role-table-pod role-table-my-pod">
              {pod(arrangement.mine.seatId)}
              {arrangement.mine.wonPileIds.map((id) => (
                <div key={id} className="role-table-hidden-hand" aria-hidden>
                  {renderPile(id, { hideTitle: true })}
                </div>
              ))}
            </div>
            {arrangement.mine.handPileId &&
              renderPile(arrangement.mine.handPileId, {
                layout: "horizontal",
                hideTitle: true,
              })}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A row of cards too long for the middle at a readable size: it scrolls
 * sideways, opening at its newest card, and fades at an edge where more
 * cards lie.
 */
function ScrollingRow({
  count,
  style,
  children,
}: {
  count: number;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const markEdges = () => {
    const el = ref.current;
    if (!el) return;
    const more = [
      el.scrollLeft > 1 ? "start" : "",
      el.scrollLeft + el.clientWidth < el.scrollWidth - 1 ? "end" : "",
    ];
    el.dataset.more = more.filter(Boolean).join(" ");
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    markEdges();
  }, [count]);
  return (
    <div
      ref={ref}
      className="role-table-scroll"
      style={style}
      onScroll={markEdges}
    >
      {children}
    </div>
  );
}
