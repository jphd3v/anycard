import type { GameLogEntry } from "../../../shared/schemas";
import { isPhrase } from "../../../shared/phrase";
import { t } from "../i18n";
import { say } from "../i18n/gameText";

/** How the table names seats and piles, so the log reads like the table. */
export type LogNaming = {
  seat(seatId: string): string;
  pile(pileId: string): string;
  /** The seat a pile belongs to, such as a hand; null for the middle. */
  ownerOf(pileId: string): string | null;
};

export type ReadableLine = {
  text: string;
  /** A new round, its result or the winner: a milestone in the record. */
  milestone: boolean;
};

type Move = NonNullable<GameLogEntry["move"]>;
type MoveEntry = GameLogEntry & { move: Move };

const isMove = (entry: GameLogEntry): entry is MoveEntry =>
  entry.kind === "move" && entry.move !== undefined;

const isSystemMove = (entry: GameLogEntry): entry is MoveEntry =>
  isMove(entry) && !entry.actorId;

const START_GAME = "start-game";

/** Kinds the engine writes for itself: whose turn it is, setup, errors. */
const INTERNAL_KINDS = new Set<GameLogEntry["kind"]>([
  "setup",
  "turn",
  "system",
  "error",
]);

function playerMove(move: Move, actorId: string, naming: LogNaming): string {
  const player = naming.seat(actorId);
  const from = naming.pile(move.from);
  const to = naming.pile(move.to);
  const { cards, count: n } = move;
  const fromOwner = naming.ownerOf(move.from);
  const toOwner = naming.ownerOf(move.to);
  if (toOwner === actorId && fromOwner !== actorId) {
    if (cards)
      return t("{player} took {cards} from {from}.", { player, cards, from });
    return n === 1
      ? t("{player} drew a card from {from}.", { player, from })
      : t("{player} drew {n} cards from {from}.", { player, n, from });
  }
  if (fromOwner === actorId && toOwner === null) {
    if (cards)
      return t("{player} played {cards} on {to}.", { player, cards, to });
    return n === 1
      ? t("{player} played a card face down on {to}.", { player, to })
      : t("{player} played {n} cards face down on {to}.", { player, n, to });
  }
  if (cards) return t("{player} moved {cards} to {to}.", { player, cards, to });
  return n === 1
    ? t("{player} moved a card to {to}.", { player, to })
    : t("{player} moved {n} cards to {to}.", { player, n, to });
}

function cardsWent(move: Move, naming: LogNaming): string {
  const to = naming.pile(move.to);
  if (move.cards) return t("{cards} went to {to}.", { cards: move.cards, to });
  return move.count === 1
    ? t("A card went to {to}.", { to })
    : t("{n} cards went to {to}.", { n: move.count, to });
}

/**
 * A run of moves by the game from one pile into two or more players' piles
 * is a deal, told in one line; cards it turns up in the middle keep their own
 * line. Returns null when the run is not a deal.
 */
function describeDeal(run: MoveEntry[], naming: LogNaming): string[] | null {
  const perSeat = new Map<string, number>();
  const middle = new Map<string, Move>();
  for (const { move } of run) {
    const owner = naming.ownerOf(move.to);
    if (owner) {
      perSeat.set(owner, (perSeat.get(owner) ?? 0) + move.count);
      continue;
    }
    const seen = middle.get(move.to);
    middle.set(
      move.to,
      seen
        ? {
            ...seen,
            count: seen.count + move.count,
            cards:
              seen.cards && move.cards
                ? `${seen.cards}, ${move.cards}`
                : undefined,
          }
        : move
    );
  }
  if (perSeat.size < 2) return null;
  const counts = [...perSeat.values()];
  const n = counts[0];
  const dealt = counts.every((count) => count === n)
    ? n === 1
      ? t("Dealt 1 card to each player.")
      : t("Dealt {n} cards to each player.", { n })
    : t("Dealt the cards.");
  return [
    dealt,
    ...[...middle.values()].map((move) => cardsWent(move, naming)),
  ];
}

/**
 * The game log as a record a player reads: who did what, in the table's own
 * words, with a deal in one line and the engine's bookkeeping (whose turn
 * it is, internal action ids, hidden cards going to other seats) left out.
 * Entries keep the redaction the server applied for this viewer.
 */
export function readableLog(
  entries: readonly GameLogEntry[],
  naming: LogNaming
): ReadableLine[] {
  const sorted = [...entries].sort((a, b) => a.index - b.index);
  const lines: ReadableLine[] = [];
  const add = (text: string, milestone = false) => {
    if (text) lines.push({ text, milestone });
  };

  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i];
    if (INTERNAL_KINDS.has(entry.kind)) continue;

    if (isSystemMove(entry)) {
      let end = i + 1;
      while (
        end < sorted.length &&
        isSystemMove(sorted[end]) &&
        (sorted[end] as MoveEntry).move.from === entry.move.from
      ) {
        end += 1;
      }
      const deal =
        end - i > 1
          ? describeDeal(sorted.slice(i, end) as MoveEntry[], naming)
          : null;
      if (deal) {
        deal.forEach((text) => add(text));
        i = end - 1;
        continue;
      }
      // Hidden cards going to someone else's pile tell this viewer nothing.
      if (!entry.move.cards && naming.ownerOf(entry.move.to)) continue;
      add(cardsWent(entry.move, naming));
      continue;
    }

    if (isMove(entry) && entry.actorId) {
      add(playerMove(entry.move, entry.actorId, naming));
      continue;
    }

    if (entry.kind === "action") {
      const { message } = entry;
      // The deal itself is told by its cards.
      if (entry.actionId === START_GAME) continue;
      if (!isPhrase(message) && message === entry.actionId) continue;
      if (isPhrase(message) && message.key === "Action done.") continue;
      add(
        entry.actorId
          ? t("{player}: {action}", {
              player: naming.seat(entry.actorId),
              action: say(message),
            })
          : say(message)
      );
      continue;
    }

    add(say(entry.message), entry.kind === "round" || entry.kind === "winner");
  }
  return lines;
}
