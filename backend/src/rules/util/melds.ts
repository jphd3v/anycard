/**
 * What the rummy games (Canasta, Burraco, Pinnacola, Gin Rummy) agree on
 * before their rules part: the card as they read it, rank order, and which
 * cards stand for others. How a meld is laid, scored or extended differs per
 * game and stays in the game's module.
 */

export type SimpleCard = { id: number; rank: string; suit: string };

export const RANK_ORDER = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
] as const;

/** Ace low: A is 1 and K is 13. */
export const RANK_TO_NUM: Record<string, number> = Object.fromEntries(
  RANK_ORDER.map((rank, index) => [rank, index + 1])
);

/** A rank's number, or -1 for a rank that is no part of a run (a joker). */
export function rankNumber(rank: string): number {
  return RANK_TO_NUM[rank] ?? -1;
}

const BLACK_SUITS = new Set(["clubs", "spades", "♣", "♠"]);

export function isBlackSuit(suit: string): boolean {
  return BLACK_SUITS.has(suit);
}

/**
 * The cards that stand for any other in a meld: jokers always, and the twos
 * `twos` names: every two, only the black ones, or none.
 */
export function wildCardRule(
  twos: "all" | "black" | "none"
): (card: SimpleCard) => boolean {
  return (card) =>
    card.rank === "JOKER" ||
    (card.rank === "2" &&
      (twos === "all" || (twos === "black" && isBlackSuit(card.suit))));
}
