import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { isTestAddress } from "./lib/mail";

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

/**
 * Removes the accounts check:online made for a run, and what they made: their
 * sessions, member records and the games they sat in. Only test addresses.
 */
export const forget = internalMutation({
  args: { emails: v.array(v.string()) },
  handler: async (ctx, { emails }) => {
    for (const raw of emails) {
      const email = raw.toLowerCase();
      if (!isTestAddress(email)) continue;
      for (const row of await ctx.db
        .query("testInbox")
        .withIndex("by_email", (q) => q.eq("email", email))
        .collect()) {
        await ctx.db.delete(row._id);
      }
      const users = await ctx.db
        .query("users")
        .withIndex("email", (q) => q.eq("email", email))
        .collect();
      for (const user of users) {
        const member = await ctx.db
          .query("members")
          .withIndex("by_user", (q) => q.eq("userId", user._id))
          .unique();
        if (member) await forgetMember(ctx, member._id);
        for (const session of await ctx.db
          .query("authSessions")
          .withIndex("userId", (q) => q.eq("userId", user._id))
          .collect()) {
          for (const token of await ctx.db
            .query("authRefreshTokens")
            .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
            .collect()) {
            await ctx.db.delete(token._id);
          }
          await ctx.db.delete(session._id);
        }
        for (const account of await ctx.db
          .query("authAccounts")
          .withIndex("userIdAndProvider", (q) => q.eq("userId", user._id))
          .collect()) {
          for (const code of await ctx.db
            .query("authVerificationCodes")
            .withIndex("accountId", (q) => q.eq("accountId", account._id))
            .collect()) {
            await ctx.db.delete(code._id);
          }
          await ctx.db.delete(account._id);
        }
        await ctx.db.delete(user._id);
      }
    }
  },
});

async function forgetMember(ctx: MutationCtx, memberId: Id<"members">) {
  const seatings = await ctx.db
    .query("seatings")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .collect();
  for (const seating of seatings) {
    const gameId = seating.gameId;
    for (const other of await ctx.db
      .query("seatings")
      .withIndex("by_game", (q) => q.eq("gameId", gameId))
      .collect()) {
      await ctx.db.delete(other._id);
    }
    for (const move of await ctx.db
      .query("moves")
      .withIndex("by_game_seq", (q) => q.eq("gameId", gameId))
      .collect()) {
      await ctx.db.delete(move._id);
    }
    for (const row of await ctx.db
      .query("tables")
      .withIndex("by_game", (q) => q.eq("gameId", gameId))
      .collect()) {
      await ctx.db.delete(row._id);
    }
    await ctx.db.delete(gameId);
  }
  for (const session of await ctx.db
    .query("sessions")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .collect()) {
    for (const here of await ctx.db
      .query("here")
      .withIndex("by_member", (q) => q.eq("memberId", memberId))
      .collect()) {
      await ctx.db.delete(here._id);
    }
    await ctx.db.delete(session._id);
  }
  await ctx.db.delete(memberId);
}
