import type { SeatView } from "../../../shared/schemas";
import { t } from "../i18n";
import { seatName } from "../i18n/gameText";

type TeamPile = { id: string; team?: readonly string[] };

/**
 * The partners' names over cards a team shares, as a team's laid cards:
 * "West & East", or "You & North" over the viewer's own team's. Null for
 * cards no team shares.
 */
export function teamCaption(
  piles: readonly TeamPile[],
  pileIds: readonly string[],
  seats: readonly Pick<SeatView, "seatId" | "name" | "ownerLabel">[],
  viewerSeatId: string | null | undefined
): string | null {
  const team = piles.find(
    (pile) => pileIds.includes(pile.id) && (pile.team?.length ?? 0) > 1
  )?.team;
  if (!team) return null;
  return [...team]
    .sort((a, b) => Number(b === viewerSeatId) - Number(a === viewerSeatId))
    .map((seatId) => {
      if (seatId === viewerSeatId) return t("You");
      return seatName(seats, seatId);
    })
    .join(" & ");
}
