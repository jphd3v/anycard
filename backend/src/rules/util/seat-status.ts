/**
 * Seat notes for `deriveSeatStatusForView`: the one count a game keeps per
 * seat, such as tricks taken or points scored, shown on the seat's pod after
 * its cards in hand.
 */
import { phrase, type Phrase, type Text } from "../../../../shared/phrase.js";

/**
 * "1 point", "34 points", "-5 points" from `phrase("{n} point")` and
 * `phrase("{n} points")`; null for zero, which the pod omits.
 */
export function counted(
  count: number,
  one: Phrase,
  many: Phrase
): Phrase | null {
  if (!count) return null;
  return { ...(Math.abs(count) === 1 ? one : many), params: { n: count } };
}

/** The notes for `seatIds`, leaving out seats without one. */
export function seatNotes(
  seatIds: readonly string[],
  note: (seatId: string) => Text | null | undefined
): Record<string, Text> {
  const notes: Record<string, Text> = {};
  for (const seatId of seatIds) {
    const text = note(seatId);
    if (text) notes[seatId] = text;
  }
  return notes;
}

/** "1 point", "34 points"; null for zero. */
export const points = (count: number) =>
  counted(count, phrase("{n} point"), phrase("{n} points"));
