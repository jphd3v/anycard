import type { PileLayout } from "../../../shared/schemas";

/**
 * Card sizes for each area of a table arranged by role. The viewer's hand is
 * the largest, and its fan tightens before its cards shrink, as a hand held
 * in real life overlaps until only the corners show.
 */

export type AreaSize = { height: number; fan: number };

export type RoleTableSizes = {
  others: AreaSize;
  /** Another seat's hand shown face up: as large as the viewer's own. */
  exposed: AreaSize;
  middle: AreaSize;
  /** Each middle pile's fan, and whether it scrolls sideways to fit. */
  middlePiles: MiddlePileSize[];
  /** The middle's cards are below a readable size for want of height. */
  middleCramped: boolean;
  /**
   * Room the middle keeps above its first row for the piles' titles, unless
   * the cards would be too small to read with it.
   */
  middleTitle: number;
  /**
   * Room the middle keeps free at its bottom for a panel over it, so its
   * cards, centred in the rest, clear the panel and move no more than they
   * must when it opens.
   */
  middleBelow: number;
  laid: AreaSize;
  hand: AreaSize;
};

type Input = {
  width: number;
  height: number;
  /** Width over height of a card face. */
  cardAspect: number;
  handCount: number;
  /** Cards in the largest face-up hand of another seat, if any. */
  exposedCount?: number;
  /** Room kept on each side of the viewer's hand for their pod beside it. */
  handBeside?: number;
  /**
   * The room the middle has and the piles drawn there, in order, and the
   * height a panel open over the middle's bottom takes (the actions).
   */
  middle?: {
    width: number;
    height: number;
    piles: MiddlePile[];
    panel?: number;
  };
  /** Taken off the laid cards' height, to leave the middle more room. */
  laidShrink?: number;
};

export type MiddlePile = {
  count: number;
  layout: PileLayout;
  /** Starts a new row of the middle, whatever room is left in the last. */
  breakBefore?: boolean;
  /**
   * Set on cards spread beside this many stacked places, standing in a
   * column at the left with the same room kept at the right: the cards wrap
   * in what is left, so they shrink to fit rather than run off the table.
   */
  asideStacks?: number;
  /**
   * Set on cards in play padded at their right by this many stacks' room, as
   * wide as the stacks at their left, so they stay centred in the row.
   */
  besideStacks?: number;
  /** Keeps its row: the cards shrink rather than wrap it onto another. */
  keepsRow?: boolean;
};
export type MiddlePileSize = { fan: number; scroll: boolean };

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Overlap that still leaves a card's corner index readable. */
const MIN_FAN = 0.22;
const OPEN_FAN = 0.4;
const SIDE_GUTTER = 24;
/** Fan of the areas other than the hands, as a share of a card's width. */
const AREA_FAN = 0.3;
/** Vertical fan, as a share of a card's height (`--fan-y` in RoleTable). */
export const FAN_Y = 0.28;
// The middle's gaps, which RoleTable gives index.css as variables, and the
// room under each pile for its count.
export const MIDDLE_ROW_GAP = 12;
export const MIDDLE_COLUMN_GAP = 20;
const PILE_FOOT = 20;
const SPREAD_GAP = 4;
const SPREAD_STABLE_COUNT = 9;
/** Room the pile's title takes above its cards. */
const PILE_TITLE = 24;
/** How far each card of a stacked pile sits from the one under it (Pile). */
const STACK_STEP = 0.25;
const MIN_MIDDLE = 36;
export const MIN_MIDDLE_ROW = MIN_MIDDLE + PILE_FOOT;
/** Smallest laid card, which a cramped middle may take room from down to. */
export const MIN_LAID = 44;
/** Smallest middle card a row may keep before it scrolls instead. */
const READABLE_MIDDLE = 56;

/**
 * Each pile's fan at this card height: a sideways row overlaps more, down to
 * the readable overlap, until it fits the room left in its row or else the
 * middle's width; one that still does not fit scrolls when `scroll` allows
 * it; and the height the rows and title take. Null when the piles, wrapped
 * into rows as the middle wraps them, do not fit, or when a pile that keeps
 * its row would wrap.
 */
function middleLayout(
  cardHeight: number,
  cardAspect: number,
  { width, height, piles }: NonNullable<Input["middle"]>,
  scroll: boolean,
  title: number
): { piles: MiddlePileSize[]; height: number } | null {
  // In whole pixels, as RoleTable draws the cards.
  const cardWidth = Math.round(cardHeight * cardAspect);
  const sizes: MiddlePileSize[] = [];
  let used = 0;
  let rowWidth = 0;
  let rowHeight = 0;
  for (const {
    count,
    layout,
    breakBefore,
    asideStacks,
    besideStacks,
    keepsRow,
  } of piles) {
    if (asideStacks !== undefined) {
      // Measured widths are rounded: keep a pixel or two in hand.
      const room = width - 2 * (cardWidth + MIDDLE_COLUMN_GAP) - 2;
      const perRow = Math.max(
        1,
        Math.floor((room + SPREAD_GAP) / (cardWidth + SPREAD_GAP))
      );
      // Sized for a fuller table than the one now, so the cards keep their
      // size and rows as they are played and taken, up to that many.
      const rows = Math.ceil(Math.max(count, SPREAD_STABLE_COUNT) / perRow);
      const spreadHeight =
        rows * cardHeight + (rows - 1) * SPREAD_GAP + PILE_FOOT + PILE_TITLE;
      const stacksHeight =
        asideStacks * (cardHeight + PILE_FOOT) +
        (asideStacks - 1) * MIDDLE_ROW_GAP;
      if (room < cardWidth) return null;
      sizes.push({ fan: cardWidth * AREA_FAN, scroll: false });
      rowHeight = Math.max(rowHeight, spreadHeight, stacksHeight);
      continue;
    }
    const extra = Math.max(count, 1) - 1;
    const pad = (besideStacks ?? 0) * (cardWidth + MIDDLE_COLUMN_GAP);
    const fitIn = (space: number) => {
      // Whole pixels too, never under the readable overlap.
      const fan = Math.max(
        Math.floor(
          extra > 0
            ? clamp(
                (space - pad - cardWidth) / extra,
                cardWidth * MIN_FAN,
                cardWidth * AREA_FAN
              )
            : cardWidth * AREA_FAN
        ),
        Math.ceil(cardHeight * cardAspect * MIN_FAN)
      );
      const full =
        pad +
        cardWidth +
        (layout === "horizontal"
          ? fan * extra
          : layout === "complete"
            ? STACK_STEP * extra
            : 0);
      const scrolls = scroll && layout === "horizontal" && full > space;
      return { fan, scrolls, w: scrolls ? space : full };
    };
    // A sideways row overlaps more to share the row with the piles before
    // it; one that cannot, or scrolls, starts a row of its own.
    const left = width - rowWidth - MIDDLE_COLUMN_GAP;
    let fit = rowWidth > 0 && !breakBefore ? fitIn(left) : null;
    if (rowWidth > 0 && (!fit || fit.scrolls || fit.w > left)) {
      if (fit && keepsRow) return null;
      used += rowHeight + MIDDLE_ROW_GAP;
      rowWidth = 0;
      rowHeight = 0;
      fit = null;
    }
    fit ??= fitIn(width);
    if (fit.w > width) return null;
    const h =
      cardHeight +
      (layout === "vertical" ? cardHeight * FAN_Y * extra : 0) +
      PILE_FOOT;
    sizes.push({ fan: fit.fan, scroll: fit.scrolls });
    rowWidth += (rowWidth > 0 ? MIDDLE_COLUMN_GAP : 0) + fit.w;
    rowHeight = Math.max(rowHeight, h);
  }
  const taken = used + rowHeight + title;
  return taken <= height ? { piles: sizes, height: taken } : null;
}

export function roleTableSizes({
  width,
  height,
  cardAspect,
  handCount,
  exposedCount = 0,
  handBeside = 0,
  middle,
  laidShrink = 0,
}: Input): RoleTableSizes {
  const area = (h: number, fanShare: number): AreaSize => ({
    height: h,
    fan: h * cardAspect * fanShare,
  });

  const othersH = clamp(height * 0.075, 36, 64);
  // Long piles in the middle overlap more, then get smaller cards, rather
  // than spill over the hand or wrap out of sight. A row too long to show in
  // full at a readable size scrolls sideways instead.
  // A table wider than tall has room across for larger cards in play.
  const largestMiddle = clamp(height * (width > height ? 0.24 : 0.15), 56, 130);
  let middleH = largestMiddle;
  let middleTitle = 0;
  let middleBelow = 0;
  let middlePiles = (middle?.piles ?? []).map(() => ({
    fan: largestMiddle * cardAspect * AREA_FAN,
    scroll: false,
  }));
  if (middle) {
    // Stacks standing aside have their titles in their own room.
    const title = middle.piles.some((pile) => pile.asideStacks !== undefined)
      ? 0
      : PILE_TITLE;
    const panel = middle.panel ?? 0;
    // The cards fit above the panel.
    const room = { ...middle, height: middle.height - panel };
    const fitted = (smallest: number, scroll: boolean, title: number) => {
      for (let h = largestMiddle; h >= smallest; h -= 2) {
        const layout = middleLayout(h, cardAspect, room, scroll, title);
        if (layout) return { h, ...layout, title };
      }
      return null;
    };
    const fit = fitted(READABLE_MIDDLE, false, title) ??
      fitted(READABLE_MIDDLE, false, 0) ??
      fitted(MIN_MIDDLE, true, title) ??
      fitted(MIN_MIDDLE, true, 0) ?? {
        h: MIN_MIDDLE,
        piles: middleLayout(MIN_MIDDLE, cardAspect, room, true, 0)?.piles ?? [],
        height: room.height,
        title: 0,
      };
    middleH = fit.h;
    middleTitle = fit.title;
    middlePiles = fit.piles;
    // Cards centred in the whole height stay put if the panel clears them;
    // else the room kept below lifts them just above it.
    middleBelow =
      panel > 0 ? clamp(2 * panel - (middle.height - fit.height), 0, panel) : 0;
  }
  const laidH = Math.max(
    clamp(height * 0.1, MIN_LAID, 90) - laidShrink,
    MIN_LAID
  );

  const usable = Math.max(width - SIDE_GUTTER - 2 * handBeside, 120);
  const n = Math.max(handCount, exposedCount, 1);
  // Tallest hand that fits the width with the tightest readable fan.
  const fitH = usable / (cardAspect * (1 + MIN_FAN * (n - 1)));
  // Two hands of full-size cards share the height with the middle.
  const handShare = exposedCount > 0 ? 0.2 : 0.24;
  const handH = clamp(Math.min(height * handShare, fitH), 56, 200);
  const handW = handH * cardAspect;
  const fanFor = (count: number) =>
    count > 1
      ? clamp((usable - handW) / (count - 1), handW * MIN_FAN, handW * OPEN_FAN)
      : 0;

  return {
    others: area(othersH, AREA_FAN),
    exposed: { height: handH, fan: fanFor(exposedCount) },
    middle: area(middleH, AREA_FAN),
    middlePiles,
    middleCramped: middle !== undefined && middleH < READABLE_MIDDLE,
    middleTitle,
    middleBelow,
    laid: area(laidH, AREA_FAN),
    hand: { height: handH, fan: fanFor(handCount) },
  };
}
