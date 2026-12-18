import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** The room every open app is in, whatever it shows. */
export const FAMILY_ROOM = "family";

/** The members here now in `room`: the family, or a game by its id. */
export async function membersHere(
  ctx: QueryCtx,
  room: string
): Promise<Set<Id<"members">>> {
  const rows = await ctx.db
    .query("here")
    .withIndex("by_room", (q) => q.eq("room", room))
    .collect();
  return new Set(rows.map((row) => row.memberId));
}
