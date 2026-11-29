import type { GameView } from "../../../shared/schemas";
import { describeLifecycle } from "../../../shared/lifecycle";

/**
 * A game against bots makes its first deal as soon as the viewer holds a
 * seat and every other seat is a bot: nobody else is coming, so there is
 * nothing to wait for, as when someone deals at a real table. Later deals
 * wait for the game's own Next round.
 */
export function botTableReadyToDeal(
  view: GameView | null,
  viewerSeatId: string | null
): boolean {
  if (!view || !viewerSeatId) return false;
  const { hasDealt, isContinuation } = describeLifecycle(view);
  if (hasDealt || isContinuation) return false;
  const seats = view.seats ?? [];
  const others = seats.filter((seat) => seat.seatId !== viewerSeatId);
  return (
    seats.some((seat) => seat.seatId === viewerSeatId) &&
    others.length > 0 &&
    others.every((seat) => seat.bot)
  );
}
