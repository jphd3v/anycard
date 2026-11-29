import type { SeatView } from "../../../shared/schemas";
import { t } from "../i18n";
import { gameWords, say } from "../i18n/gameText";
import type { Text } from "../../../shared/phrase";

/**
 * A scoreboard cell whose whole text is a seat id names that seat instead,
 * as a score sheet at a real table names the players: "You" for the viewer,
 * otherwise the seat's name. Rule modules write seat ids (P1, N) into their
 * scoreboards, and only the client knows who is looking.
 */
export function scoreText(
  text: Text,
  seats: readonly SeatView[],
  viewerSeatId: string | null
): string {
  const seat = seats.find((s) => s.seatId === text);
  if (typeof text !== "string") return say(text);
  if (!seat) return gameWords(null, text);
  if (seat.seatId === viewerSeatId) return t("You");
  return seat.name ? gameWords(null, seat.name) : text;
}
