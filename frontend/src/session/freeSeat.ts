import type { OpenTable } from "../../../shared/schemas";

/** The first seat at a table nobody holds and no bot plays; null when full. */
export function firstFreeSeat(table: Pick<OpenTable, "seats">): string | null {
  return (
    table.seats.find((seat) => seat.holder === null && !seat.isBot)?.seatId ??
    null
  );
}
