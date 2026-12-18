import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import type { FamilyJoinAck, FamilyPerson } from "../shared/schemas.js";
import { currentMember } from "./lib/access";
import { anonymousSignIn } from "./auth";
import { FAMILY_ROOM, membersHere } from "./lib/presence";

const MAX_NAME_LENGTH = 24;
const WRONG_CODE_WINDOW_MS = 10 * 60 * 1000;
/** Wrong family codes an account may enter per window before it must wait. */
const MAX_WRONG_CODES = 5;
/**
 * Wrong codes from everyone per window before joining stops for everyone, so
 * guesses spread over many accounts stay slow. Each stop lasts twice as long
 * as the one before, until an hour passes without a wrong code.
 */
const MAX_WRONG_CODES_IN_ALL = 20;
const FIRST_STOP_MS = 60 * 1000;
const LONGEST_STOP_MS = 60 * 60 * 1000;
const ALL = "all";

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
  );
}

async function sameCode(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function attemptsFor(ctx: MutationCtx, key: string) {
  return await ctx.db
    .query("familyAttempts")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

/** Wrong codes counted in the current window, for one key. */
function inWindow(
  row: { windowStart: number; count: number } | null,
  now: number
): number {
  if (!row || now - row.windowStart >= WRONG_CODE_WINDOW_MS) return 0;
  return row.count;
}

async function noteWrongCode(ctx: MutationCtx, key: string, now: number) {
  const row = await attemptsFor(ctx, key);
  const count = inWindow(row, now) + 1;
  const windowStart = count === 1 ? now : row!.windowStart;
  if (key !== ALL) {
    if (row) await ctx.db.patch(row._id, { windowStart, count });
    else await ctx.db.insert("familyAttempts", { key, windowStart, count });
    return;
  }
  let nextStopMs = row?.nextStopMs ?? FIRST_STOP_MS;
  if (now - (row?.lastWrongAt ?? -Infinity) >= LONGEST_STOP_MS) {
    nextStopMs = FIRST_STOP_MS;
  }
  const fields =
    count > MAX_WRONG_CODES_IN_ALL
      ? {
          windowStart: now,
          count: 0,
          stoppedUntil: now + nextStopMs,
          nextStopMs: Math.min(nextStopMs * 2, LONGEST_STOP_MS),
          lastWrongAt: now,
        }
      : { windowStart, count, nextStopMs, lastWrongAt: now };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert("familyAttempts", { key, ...fields });
}

/** Joins the family with its code under a name, or renames a member. */
export const join = mutation({
  args: { code: v.string(), name: v.string() },
  handler: async (ctx, { code, name: nameInput }): Promise<FamilyJoinAck> => {
    const familyCode = process.env.FAMILY_CODE?.trim();
    if (!familyCode) return { ok: false, reason: "unavailable" };
    const userId = await getAuthUserId(ctx);
    if (!userId) return { ok: false, reason: "not-signed-in" };

    const now = Date.now();
    const userKey = `user:${userId}`;
    const all = await attemptsFor(ctx, ALL);
    const mine = await attemptsFor(ctx, userKey);
    if (
      now < (all?.stoppedUntil ?? 0) ||
      inWindow(mine, now) >= MAX_WRONG_CODES
    ) {
      return { ok: false, reason: "too-many-tries" };
    }
    if (!(await sameCode(code.trim(), familyCode))) {
      await noteWrongCode(ctx, userKey, now);
      await noteWrongCode(ctx, ALL, now);
      return { ok: false, reason: "wrong-code" };
    }
    if (mine) await ctx.db.delete(mine._id);

    const name = nameInput.trim();
    if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
      return { ok: false, reason: "bad-name" };
    }
    const sameName = await ctx.db
      .query("members")
      .withIndex("by_name", (q) => q.eq("name", name))
      .first();
    if (sameName && sameName.userId !== userId) {
      return { ok: false, reason: "name-taken" };
    }
    const member = await currentMember(ctx);
    if (member) await ctx.db.patch(member._id, { name });
    else await ctx.db.insert("members", { userId, name, joinedAt: now });
    return { ok: true };
  },
});

/**
 * How people sign in here. Where anyone may sign in without an address
 * (development and tests), clients do so by themselves and show no sign-in.
 */
export const config = query({
  args: {},
  handler: async () => ({ anonymousSignIn }),
});

/** The caller's user id, which `people` lists them by; null signed out. */
export const me = query({
  args: {},
  handler: async (ctx): Promise<string | null> => await getAuthUserId(ctx),
});

/** Whether the caller may play online here. */
export const status = query({
  args: {},
  handler: async (ctx) => {
    const member = await currentMember(ctx);
    return {
      required: true,
      member: member !== null,
      name: member?.name ?? null,
    };
  },
});

/** Every member, for members only. */
export const people = query({
  args: {},
  handler: async (ctx): Promise<FamilyPerson[]> => {
    if (!(await currentMember(ctx))) return [];
    const members = await ctx.db.query("members").collect();
    const online = await membersHere(ctx, FAMILY_ROOM);
    return members
      .map((member) => ({
        id: member.userId,
        name: member.name,
        online: online.has(member._id),
        lastSeenAt:
          member.lastSeenAt === undefined
            ? null
            : new Date(member.lastSeenAt).toISOString(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});
