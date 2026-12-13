import type { GameLayout, GameView, PileView } from "../../../shared/schemas";
import { isIdleEmptyPlace, playTargets } from "./emptyPlaces";
import { seatEdges, type SeatEdge } from "./seatEdges";

/**
 * Where each pile sits when a small screen arranges the table by pile role
 * instead of the game's grid layout: the other players around the table in
 * their places from the layout, what is in play in the middle, and the
 * viewer's own cards at the bottom.
 */

export type { SeatEdge } from "./seatEdges";

export type ArrangedSeat = {
  seatId: string;
  edge: SeatEdge;
  /** Hand pile, when the seat has one. */
  handPileId?: string;
  cardCount: number;
  /** Shown when the viewer may see all the hand's cards, as with an exposed hand. */
  handFaceUp: boolean;
  /** The seat's own laid-down cards and tableau, then its team's. */
  pileIds: string[];
  /**
   * Cards the seat or its team has won. They are not drawn: the phone keeps
   * them out of sight at the seat, so cards collected there travel to it.
   */
  wonPileIds: string[];
};

export type RoleArrangement = {
  /** Everyone but the viewer, in playing order after the viewer. */
  others: ArrangedSeat[];
  /** Stock, discard, cards in play and cards put aside, in game order. */
  middle: string[];
  /** The viewer's seat; null for a viewer without a seat. */
  mine: ArrangedSeat | null;
};

const MIDDLE_ROLES = new Set(["stock", "discard", "play", "aside"]);
const SEAT_ROLES = new Set(["laid", "tableau"]);

// The cards drawn, not `totalCards`: the view presenter animates moves frame by
// frame through `cards` and leaves the total as it was.
const countOf = (pile: PileView) => pile.cards.length;

function shows(
  pile: PileView,
  targets: ReadonlySet<string>,
  onTable: ReadonlySet<string>,
  /** Piles whose place the layout keeps while they are empty. */
  kept: ReadonlySet<string>
): boolean {
  if (!onTable.has(pile.id)) return false;
  if (kept.has(pile.id)) return true;
  return (
    (countOf(pile) > 0 || targets.has(pile.id)) &&
    !isIdleEmptyPlace(pile, targets)
  );
}

/**
 * `onTable` holds the piles the game's layout puts on the table; only those
 * are drawn, as on larger screens. A card leaving a pile that is not on the
 * table (a stock the game keeps out of sight) animates from the header, so
 * drawing that pile here as well would show the card twice.
 */
export function arrangeByRole(
  view: GameView,
  viewerSeatId: string | null,
  onTable: ReadonlySet<string>,
  /** The game's layout; its seat zones give each seat its edge. */
  layout?: GameLayout | null
): RoleArrangement {
  const edges = viewerSeatId
    ? seatEdges(
        (view.seats ?? []).map((seat) => seat.seatId),
        viewerSeatId,
        (seatId) => {
          const owned = view.piles.filter((pile) => pile.ownerId === seatId);
          return [
            ...owned.filter((pile) => pile.role === "hand"),
            ...owned,
          ].map((pile) => pile.id);
        },
        layout
      )
    : new Map<string, SeatEdge>();
  const seatIds = (view.seats ?? []).map((seat) => seat.seatId);
  const targets = playTargets(view);
  const kept = new Set(
    Object.entries(layout?.pileStyles ?? {})
      .filter(([, style]) => style.keepPlace)
      .map(([id]) => id)
  );
  /** Piles a legal move fills from a pile that is not the mover's own. */
  const takenFromTable = new Set(
    (view.legalIntents ?? []).flatMap((intent) =>
      intent.type === "move" &&
      view.piles.find((pile) => pile.id === intent.fromPileId)?.ownerId !==
        intent.playerId
        ? [intent.toPileId]
        : []
    )
  );
  const belongsTo = (pile: PileView, seatId: string) => pile.ownerId === seatId;
  const sharedWith = (pile: PileView, seatId: string) =>
    !pile.ownerId && (pile.team ?? []).includes(seatId);

  // Team piles show once: with the viewer when the viewer is on the team,
  // otherwise with the first teammate in playing order.
  const placedTeamPiles = new Set<string>();

  const seatFor = (seatId: string): ArrangedSeat => {
    const piles = view.piles;
    const hand = piles.find(
      (pile) => belongsTo(pile, seatId) && pile.role === "hand"
    );
    // A hand that is a holding place (its place kept between turns), which
    // the layout's grid sets among the seat's own table cards, as Golf's
    // drawn card beside its four, lies with them rather than apart.
    const zoneOf = (id: string) =>
      layout?.zones.find((zone) => zone.pileGrid?.[id]);
    const handAmongCards =
      !!hand &&
      kept.has(hand.id) &&
      !!zoneOf(hand.id) &&
      piles.some(
        (pile) =>
          belongsTo(pile, seatId) &&
          SEAT_ROLES.has(pile.role ?? "") &&
          zoneOf(pile.id) === zoneOf(hand.id)
      );
    const own = piles.filter(
      (pile) =>
        belongsTo(pile, seatId) &&
        (SEAT_ROLES.has(pile.role ?? "") ||
          (handAmongCards && pile === hand)) &&
        shows(pile, targets, onTable, kept)
    );
    const team = piles.filter(
      (pile) =>
        sharedWith(pile, seatId) &&
        SEAT_ROLES.has(pile.role ?? "") &&
        !placedTeamPiles.has(pile.id) &&
        shows(pile, targets, onTable, kept)
    );
    for (const pile of team) placedTeamPiles.add(pile.id);
    // Won cards are kept at their seat even when the layout places their
    // pile nowhere, so cards collected there travel to the seat. A team's
    // are kept with the teammate whose turn it is (in trick games, the one
    // who took the last trick), else with the first teammate.
    const keepsTeamWon = (pile: PileView) => {
      const team = pile.team ?? [];
      return view.currentPlayer && team.includes(view.currentPlayer)
        ? view.currentPlayer === seatId
        : !placedTeamPiles.has(`won:${pile.id}`);
    };
    const won = piles.filter(
      (pile) =>
        pile.role === "won" &&
        (belongsTo(pile, seatId) ||
          (sharedWith(pile, seatId) && keepsTeamWon(pile)))
    );
    for (const pile of won) placedTeamPiles.add(`won:${pile.id}`);
    return {
      seatId,
      edge: edges.get(seatId) ?? "top",
      // An empty hand of the viewer's is not laid out as a place, as nobody
      // lays out an empty hand; their pod stands at the bottom instead.
      // Another seat's hand is kept at its seat even when empty, so cards
      // dealt to it travel there.
      handPileId: handAmongCards
        ? undefined
        : seatId === viewerSeatId
          ? // An empty hand of yours shows while a card may be taken into it
            // from the table, or always when the layout keeps its place, as
            // Golf's drawn card; otherwise, cards moved between your own
            // piles included, it leaves no empty place.
            hand &&
            (layout?.pileStyles?.[hand.id]?.keepPlace
              ? onTable.has(hand.id)
              : shows(hand, targets, onTable, kept) &&
                (countOf(hand) > 0 || takenFromTable.has(hand.id)))
            ? hand.id
            : undefined
          : hand && onTable.has(hand.id)
            ? hand.id
            : undefined,
      // A hand laid among the table cards is seen there, not counted.
      cardCount: hand && !handAmongCards ? countOf(hand) : 0,
      // A hand counts as shown only when the viewer sees all of it, as an
      // exposed hand; cards known from an earlier pick-up do not show it.
      handFaceUp:
        !!hand &&
        hand.cards.length > 0 &&
        hand.cards.every((card) => !card.faceDown),
      pileIds: [...own, ...team].map((pile) => pile.id),
      wonPileIds: won.map((pile) => pile.id),
    };
  };

  const viewerIndex = viewerSeatId ? seatIds.indexOf(viewerSeatId) : -1;
  // The viewer's team piles are placed first, so they stay at the bottom.
  const mine = viewerIndex >= 0 ? seatFor(seatIds[viewerIndex]) : null;
  const order =
    viewerIndex >= 0
      ? [...seatIds.slice(viewerIndex + 1), ...seatIds.slice(0, viewerIndex)]
      : seatIds;
  const others = order.map(seatFor);

  const middle = view.piles
    .filter((pile) => onTable.has(pile.id))
    .filter((pile) => MIDDLE_ROLES.has(pile.role ?? ""))
    .filter(
      (pile) =>
        pile.role !== "aside" || countOf(pile) > 0 || targets.has(pile.id)
    )
    .filter((pile) => !isIdleEmptyPlace(pile, targets))
    .map((pile) => pile.id);

  return { others, middle, mine };
}
