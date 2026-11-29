import type { PilePropertyOverrides } from "../../../../shared/schemas.js";
import type { EngineEvent } from "../../../../shared/validation.js";
import { phrase, seatRef } from "../../../../shared/phrase.js";
import type { ValidationState } from "../../validation-state.js";

/** A card in a trick, as the games that share the plain winner rule read it. */
export type TrickCard = {
  player: string;
  rank: string;
  suit: string;
  cardId: number;
};

/**
 * Who takes a trick played under the plain rule: the highest trump if any
 * was played, else the highest card of the suit led (the first card's). A
 * game with its own winner rule (Joker, Skruuvi) does not use it.
 * `rankValue` ranks a game's cards, higher beating lower.
 */
export function plainTrickWinner<T extends TrickCard>(
  cards: readonly T[],
  rankValue: (rank: string) => number,
  trumpSuit: string | null
): T | null {
  const lead = cards[0];
  if (!lead) return null;
  const ruffs = trumpSuit
    ? cards.filter((card) => card.suit === trumpSuit)
    : [];
  const contenders =
    ruffs.length > 0 ? ruffs : cards.filter((card) => card.suit === lead.suit);
  return contenders.reduce((best, card) =>
    rankValue(card.rank) > rankValue(best.rank) ? card : best
  );
}

/**
 * The events that take a trick to `toPileId`: its cards move, and the
 * caption under the trick goes (`captioned`: the game puts one there).
 */
export function collectTrick(input: {
  state: Pick<ValidationState, "pileProperties">;
  toPileId: string;
  cardIds: number[];
  captioned: boolean;
  trickPileId: string;
}): EngineEvent[] {
  const { trickPileId } = input;
  const cardIds = input.cardIds as [number, ...number[]];
  const move: EngineEvent = {
    type: "move-cards",
    fromPileId: trickPileId,
    toPileId: input.toPileId,
    cardIds,
  };
  return input.captioned
    ? [move, clearTrickCaption(input.state, trickPileId)]
    : [move];
}

/** What a caption event reads: the properties the rules have set so far. */
type Held = Pick<ValidationState, "pileProperties">;

/**
 * `set-pile-properties` replaces the whole map, so a caption event carries
 * every other pile's properties along, from the state the move starts in.
 */
function withPile(
  held: Held,
  pileId: string,
  next: PilePropertyOverrides
): EngineEvent {
  const others = Object.fromEntries(
    Object.entries(held.pileProperties ?? {}).filter(([id]) => id !== pileId)
  );
  return {
    type: "set-pile-properties",
    properties:
      Object.keys(next).length > 0 ? { ...others, [pileId]: next } : others,
  };
}

/**
 * Names under the trick who played its cards, in order, with an empty place
 * for each seat still to play: "W-S-N-" after three cards of four. Clear it
 * with `clearTrickCaption` once the trick is taken.
 */
export function trickCaption(
  held: Held,
  trickPileId: string,
  players: readonly string[],
  seatCount: number
): EngineEvent {
  const places = Array.from({ length: seatCount }, (_, i) => players[i] ?? "");
  const params = Object.fromEntries(
    places.map((player, i) => [`p${i}`, player ? seatRef(player) : ""])
  );
  return withPile(held, trickPileId, {
    ...held.pileProperties?.[trickPileId],
    caption: phrase(places.map((_, i) => `{p${i}}`).join("-"), params),
  });
}

/** No caption under the trick, for when it has been taken; other properties stay. */
export function clearTrickCaption(
  held: Held,
  trickPileId: string
): EngineEvent {
  const rest: PilePropertyOverrides = { ...held.pileProperties?.[trickPileId] };
  delete rest.caption;
  return withPile(held, trickPileId, rest);
}
