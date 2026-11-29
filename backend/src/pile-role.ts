import type { Pile, PileRole } from "../../shared/schemas.js";

/**
 * A pile's role at the table: the one its game gives it, or else the usual
 * one for its owner and visibility. A pile only its owner sees is that
 * seat's hand; other owned piles are laid down when face up and a tableau
 * when face down; an unowned face-down pile is the stock, an unowned face-up one is
 * in play. Games name the piles these defaults get wrong (a discard pile, won
 * cards, a crib).
 */
export function pileRole(
  pile: Pick<Pile, "ownerId" | "visibility" | "role">
): PileRole {
  if (pile.role) return pile.role;
  if (pile.ownerId) {
    if (pile.visibility === "owner") return "hand";
    return pile.visibility === "public" ? "laid" : "tableau";
  }
  return pile.visibility === "public" ? "play" : "stock";
}
