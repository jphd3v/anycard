import type { CardView } from "../../../shared/schemas";

/**
 * The cards of another seat's hand as the table draws them: all face up when
 * the viewer may see the whole hand, as Bridge's dummy, otherwise all face
 * down. A hand with a few known cards would read as a glitch, one face among
 * backs; the known cards stay in the game log.
 */
export function othersHandCards(cards: CardView[]): CardView[] {
  if (cards.every((card) => card.faceDown)) return cards;
  if (cards.every((card) => !card.faceDown)) return cards;
  return cards.map((card) =>
    card.faceDown
      ? card
      : {
          id: card.id,
          faceDown: true,
          ...(card.rotationDeg === undefined
            ? {}
            : { rotationDeg: card.rotationDeg }),
        }
  );
}
