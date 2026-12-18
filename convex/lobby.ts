import { query } from "./_generated/server";
import type { ActiveGameSummary, OpenTable } from "../shared/schemas.js";
import { currentMember } from "./lib/access";

/** How many tables Home lists at most. */
const LISTED = 50;

/** Tables with people and a free seat, newest first, for the family. */
export const openTables = query({
  args: {},
  handler: async (ctx): Promise<OpenTable[]> => {
    if (!(await currentMember(ctx))) return [];
    const rows = await ctx.db
      .query("tables")
      .withIndex("by_open", (q) => q.eq("open", true))
      .order("desc")
      .take(LISTED);
    return rows.map((row) => ({
      gameId: row.gameId,
      rulesId: row.rulesId,
      gameName: row.gameName,
      seats: row.seats.map((seat) => ({
        seatId: seat.seatId,
        name: seat.name,
        holder: seat.holder ?? null,
        isBot: seat.isBot,
      })),
    }));
  },
});

/** The games the caller sits in, newest first: where each one stands. */
export const myGames = query({
  args: {},
  handler: async (ctx): Promise<ActiveGameSummary[]> => {
    const member = await currentMember(ctx);
    if (!member) return [];
    const seatings = await ctx.db
      .query("seatings")
      .withIndex("by_member", (q) => q.eq("memberId", member._id))
      .order("desc")
      .take(LISTED * 2);
    const rows = await Promise.all(
      seatings.map((seating) =>
        ctx.db
          .query("tables")
          .withIndex("by_game", (q) => q.eq("gameId", seating.gameId))
          .unique()
      )
    );
    return rows.flatMap((row) =>
      row
        ? [
            {
              gameId: row.gameId,
              rulesId: row.rulesId,
              numSeats: row.seats.length,
              numOccupiedSeats: row.seats.filter(
                (seat) => seat.isBot || seat.holder
              ).length,
              hasWinner: row.phase === "finished",
              status: row.phase === "open" ? "waiting" : row.phase,
              currentPlayer: row.currentPlayer,
            },
          ]
        : []
    );
  },
});
