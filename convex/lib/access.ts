import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** The signed-in caller's family membership, or null. */
export async function currentMember(
  ctx: QueryCtx
): Promise<Doc<"members"> | null> {
  const userId = await getAuthUserId(ctx);
  if (!userId) return null;
  return await ctx.db
    .query("members")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

/** Online play is for family members only. */
export async function requireMember(ctx: QueryCtx): Promise<Doc<"members">> {
  const member = await currentMember(ctx);
  if (!member) {
    throw new ConvexError({
      code: "family-required",
      message: "Join the family to play online.",
    });
  }
  return member;
}
