import { phrase, type Text } from "../../../../shared/phrase.js";

const SUIT_NAMES: Record<string, Text> = {
  clubs: phrase("Clubs"),
  diamonds: phrase("Diamonds"),
  hearts: phrase("Hearts"),
  spades: phrase("Spades"),
};

/** A French suit by name ("hearts"), for a sentence or a button; others as given. */
export const suitName = (suit: string): Text =>
  SUIT_NAMES[suit.toLowerCase()] ?? suit;
