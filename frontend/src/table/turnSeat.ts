import type { GameView } from "../../../shared/schemas";
import { playersWaitedFor } from "./waiting";

/**
 * The seat whose pod shows the turn. Usually the current player; but when
 * the viewer, to move, may only move cards of one other seat (as declarer
 * plays from dummy), that seat is the one playing, so it shows the turn.
 * Nobody's, while the table waits for people to sit down.
 */
export function turnSeat(
  view: GameView,
  viewerSeatId: string | null
): string | null | undefined {
  if (playersWaitedFor(view) > 0) return null;
  const current = view.currentPlayer;
  if (view.currentSeatId && view.currentSeatId !== current)
    return view.currentSeatId;
  if (!viewerSeatId || current !== viewerSeatId) return current;
  const owners = new Set(
    (view.legalIntents ?? []).flatMap((intent) =>
      intent.type === "move"
        ? [view.piles.find((pile) => pile.id === intent.fromPileId)?.ownerId]
        : []
    )
  );
  const [owner] = owners;
  return owners.size === 1 && owner && owner !== viewerSeatId ? owner : current;
}
