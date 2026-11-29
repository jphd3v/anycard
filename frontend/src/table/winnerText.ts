import type { GameOutcome } from "../../../shared/schemas";
import { outcomeNames } from "../../../shared/outcome";
import type { SeatStatus } from "../../../shared/schemas";
import { t } from "../i18n";
import { gameWords } from "../i18n/gameText";

export function winnerText(
  winnerId: string,
  winnerLabel: string | undefined,
  seats: SeatStatus[],
  viewerSeatId?: string | null
) {
  const seat = seats.find((s) => s.playerId === winnerId);
  const tie = /^Tie at (\d+)$/.exec(winnerId);
  const name =
    winnerId === viewerSeatId
      ? t("You")
      : (seat?.name && gameWords(null, seat.name)) ||
        (tie ? t("Tie at {n}", { n: tie[1] }) : gameWords(null, winnerId));
  const label = winnerLabel?.trim()
    ? gameWords(null, winnerLabel.trim())
    : t("Winner");
  return { name, label };
}

/**
 * The end sheet's line: who won, who lost, or that nobody won. A game that
 * names its tie (the score it ended on) keeps that wording.
 */
export function outcomeText(
  outcome: GameOutcome,
  winner: string | null,
  winnerLabel: string | undefined,
  seats: SeatStatus[],
  viewerSeatId?: string | null
) {
  if (outcome.kind === "tie") {
    if (winner && /^Tie at \d+$/.test(winner)) {
      return winnerText(winner, winnerLabel, seats, viewerSeatId);
    }
    return { name: t("Tie"), label: t("Result") };
  }
  const parts = outcomeNames(outcome).map((name) =>
    winnerText(name, winnerLabel, seats, viewerSeatId)
  );
  const label =
    outcome.kind === "lost" && !winnerLabel?.trim()
      ? t("Loser")
      : parts[0].label;
  return { name: parts.map((part) => part.name).join(", "), label };
}
