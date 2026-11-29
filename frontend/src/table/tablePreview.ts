import type { PileView } from "../../../shared/schemas";

/** A card as [rank, suit]; null for one lying face down. */
export type PreviewCard = [rank: string, suit: string] | null;

/**
 * What Home draws of a game in progress: the viewer's hand, how many cards
 * the others hold and what lies in the middle. Small enough to keep with the
 * game's entry, and the same for every game.
 */
export type TablePreviewData = {
  mine: PreviewCard[];
  mineCount: number;
  /** Cards in each other seat's hand, in playing order after the viewer. */
  others: number[];
  middle: PreviewCard[];
};

const MAX_MINE = 8;
const MAX_MIDDLE = 5;
const MAX_IN_PLAY = 4;

const cardOf = (card: PileView["cards"][number]): PreviewCard =>
  card.faceDown || !card.rank || !card.suit ? null : [card.rank, card.suit];

/** The piles' top cards; a pile in play shows the last few. */
function middleOf(piles: readonly PileView[]): PreviewCard[] {
  const cards: PreviewCard[] = [];
  for (const pile of piles) {
    if (pile.ownerId || pile.cards.length === 0) continue;
    if (pile.role === "stock") {
      cards.push(null);
    } else if (pile.role === "discard") {
      cards.push(cardOf(pile.cards[pile.cards.length - 1]));
    } else if (pile.role === "play") {
      cards.push(...pile.cards.slice(-MAX_IN_PLAY).map(cardOf));
    }
  }
  return cards.slice(0, MAX_MIDDLE);
}

const handOf = (piles: readonly PileView[], seatId: string): PileView[] =>
  piles.filter((pile) => pile.ownerId === seatId && pile.role === "hand");

export function tablePreviewOf(
  view: { piles: readonly PileView[]; seats?: readonly { seatId: string }[] },
  viewerSeatId: string
): TablePreviewData {
  const hand = handOf(view.piles, viewerSeatId).flatMap((pile) => pile.cards);
  const seatIds = (view.seats ?? []).map((seat) => seat.seatId);
  const at = seatIds.indexOf(viewerSeatId);
  const after =
    at < 0 ? seatIds : [...seatIds.slice(at + 1), ...seatIds.slice(0, at)];
  return {
    mine: hand.slice(0, MAX_MINE).map(cardOf),
    mineCount: hand.length,
    others: after.map((seatId) =>
      handOf(view.piles, seatId).reduce((n, pile) => n + pile.cards.length, 0)
    ),
    middle: middleOf(view.piles),
  };
}
