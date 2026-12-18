import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  type MutationCtx,
} from "./_generated/server";
import { PRESENCE_HEARTBEAT_MS } from "../shared/online-table.js";
import { requireMember } from "./lib/access";
import { FAMILY_ROOM, membersHere } from "./lib/presence";
import { AWAY_TURN_MS, awaySeatToMove, readTable } from "./lib/table";

/** An app that missed two heartbeats and a half has gone. */
const SESSION_TTL_MS = PRESENCE_HEARTBEAT_MS * 2.5;

async function sessionOf(ctx: MutationCtx, sessionId: string) {
  return await ctx.db
    .query("sessions")
    .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
    .unique();
}

async function enterRoom(
  ctx: MutationCtx,
  memberId: Id<"members">,
  room: string
): Promise<void> {
  const row = await ctx.db
    .query("here")
    .withIndex("by_room", (q) => q.eq("room", room).eq("memberId", memberId))
    .unique();
  if (!row) await ctx.db.insert("here", { room, memberId });
}

/**
 * The member's app left `room`; once none of their apps is there, they are
 * away. A turn that waits for someone away at a game goes to a bot later.
 */
async function leaveRoom(
  ctx: MutationCtx,
  memberId: Id<"members">,
  room: string
): Promise<void> {
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .collect();
  const stillHere =
    room === FAMILY_ROOM
      ? sessions.length > 0
      : sessions.some((session) => session.gameId === room);
  if (stillHere) return;
  const row = await ctx.db
    .query("here")
    .withIndex("by_room", (q) => q.eq("room", room).eq("memberId", memberId))
    .unique();
  if (row) await ctx.db.delete(row._id);
  if (room === FAMILY_ROOM) {
    await ctx.db.patch(memberId, { lastSeenAt: Date.now() });
    return;
  }
  const gameId = ctx.db.normalizeId("games", room);
  const game = gameId ? await ctx.db.get(gameId) : null;
  if (!game) return;
  if (awaySeatToMove(readTable(game), await membersHere(ctx, room))) {
    await ctx.scheduler.runAfter(AWAY_TURN_MS, internal.turns.awayCheck, {
      gameId: game._id,
      revision: game.revision,
    });
  }
}

async function close(ctx: MutationCtx, session: Doc<"sessions">) {
  await ctx.db.delete(session._id);
  if (session.gameId) await leaveRoom(ctx, session.memberId, session.gameId);
  await leaveRoom(ctx, session.memberId, FAMILY_ROOM);
}

/**
 * An open app is still here, showing `gameId` or no game. Each app sends one
 * every `PRESENCE_HEARTBEAT_MS` with its own random `sessionId`, and at once
 * when it shows another game.
 */
export const heartbeat = mutation({
  args: { sessionId: v.string(), gameId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const member = await requireMember(ctx);
    // Only the id: reading the game would make heartbeats conflict with moves.
    const gameId =
      (args.gameId && ctx.db.normalizeId("games", args.gameId)) || undefined;
    const deadline = Date.now() + SESSION_TTL_MS;
    const session = await sessionOf(ctx, args.sessionId);
    if (!session) {
      await ctx.db.insert("sessions", {
        sessionId: args.sessionId,
        memberId: member._id,
        gameId,
        deadline,
      });
      await enterRoom(ctx, member._id, FAMILY_ROOM);
      if (gameId) await enterRoom(ctx, member._id, gameId);
      await ctx.scheduler.runAt(deadline, internal.presence.expire, {
        sessionId: args.sessionId,
      });
      return null;
    }
    if (session.memberId !== member._id) {
      throw new ConvexError({
        code: "session-taken",
        message: "This session belongs to someone else.",
      });
    }
    await ctx.db.patch(session._id, { deadline, gameId });
    if (session.gameId !== gameId) {
      if (gameId) await enterRoom(ctx, member._id, gameId);
      if (session.gameId) await leaveRoom(ctx, member._id, session.gameId);
    }
    return null;
  },
});

/** The app is closing: its member is no longer here through it. */
export const disconnect = mutation({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }): Promise<null> => {
    const member = await requireMember(ctx);
    const session = await sessionOf(ctx, sessionId);
    if (session?.memberId === member._id) await close(ctx, session);
    return null;
  },
});

/**
 * Closes a session that stopped sending heartbeats. One run per session waits
 * for its deadline, moving along with it while heartbeats arrive.
 */
export const expire = internalMutation({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const session = await sessionOf(ctx, sessionId);
    if (!session) return;
    if (session.deadline > Date.now()) {
      await ctx.scheduler.runAt(session.deadline, internal.presence.expire, {
        sessionId,
      });
      return;
    }
    await close(ctx, session);
  },
});
