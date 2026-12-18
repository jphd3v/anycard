import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

export const put = internalMutation({
  args: { email: v.string(), code: v.string() },
  handler: async (ctx, { email, code }) => {
    await ctx.db.insert("testInbox", { email, code, sentAt: Date.now() });
  },
});

/** The newest code sent to a test address. */
export const latest = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const row = await ctx.db
      .query("testInbox")
      .withIndex("by_email", (q) => q.eq("email", email.toLowerCase()))
      .order("desc")
      .first();
    return row?.code ?? null;
  },
});

const KEEP_MS = 24 * 60 * 60 * 1000;

export const clearOld = internalMutation({
  args: {},
  handler: async (ctx) => {
    const old = await ctx.db.query("testInbox").take(500);
    for (const row of old) {
      if (row.sentAt < Date.now() - KEEP_MS) await ctx.db.delete(row._id);
    }
  },
});
