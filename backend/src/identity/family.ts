import { createHash, timingSafeEqual } from "node:crypto";
import type { FamilyJoinAck, FamilyPerson } from "../../../shared/schemas.js";
import { getEnvironmentConfig } from "../config.js";
import { getIdentityClient } from "./supabase-identity.js";
import { createRateLimit } from "../util/rate-limit.js";

/**
 * The family: the signed-in accounts that joined with the deployment's family
 * code. When accounts are on, only members play online. Members are kept in
 * the `anycard.players` table; the code lives only in server configuration.
 */

export type FamilyStore = {
  isMember(userId: string): Promise<boolean>;
  /** Adds or renames the member; another member may already use the name. */
  addMember(userId: string, name: string): Promise<"ok" | "name-taken">;
  listMembers(): Promise<
    { id: string; name: string; lastSeenAt: string | null }[]
  >;
  markSeen(userId: string, at: Date): Promise<void>;
};

const MAX_NAME_LENGTH = 24;
const WRONG_CODE_WINDOW_MS = 10 * 60 * 1000;
/** Wrong family codes an account may enter per window before it must wait. */
const MAX_WRONG_CODES = 5;
/** The same per address, so fresh accounts from one place don't reset it. */
const MAX_WRONG_CODES_PER_ADDRESS = 10;
/**
 * Wrong codes from everyone per window before joining stops for everyone, so
 * guesses spread over many accounts and addresses stay slow. Each stop lasts
 * twice as long as the one before, until an hour passes without a wrong code.
 */
const MAX_WRONG_CODES_IN_ALL = 20;
const FIRST_STOP_MS = 60 * 1000;
const LONGEST_STOP_MS = 60 * 60 * 1000;

const digest = (value: string) => createHash("sha256").update(value).digest();

export function createFamily(store: FamilyStore, familyCode: string | null) {
  const members = new Set<string>();
  const wrongByAccount = createRateLimit(MAX_WRONG_CODES, WRONG_CODE_WINDOW_MS);
  const wrongByAddress = createRateLimit(
    MAX_WRONG_CODES_PER_ADDRESS,
    WRONG_CODE_WINDOW_MS
  );
  const wrongInAll = createRateLimit(
    MAX_WRONG_CODES_IN_ALL,
    WRONG_CODE_WINDOW_MS
  );
  let stoppedUntil = 0;
  let nextStopMs = FIRST_STOP_MS;
  let lastWrongAt = Number.NEGATIVE_INFINITY;
  const noteWrongCode = (userId: string, address: string, now: number) => {
    wrongByAccount.record(userId, now);
    wrongByAddress.record(address, now);
    if (now - lastWrongAt >= LONGEST_STOP_MS) nextStopMs = FIRST_STOP_MS;
    lastWrongAt = now;
    wrongInAll.record("all", now);
    if (wrongInAll.allows("all", now)) return;
    stoppedUntil = now + nextStopMs;
    nextStopMs = Math.min(nextStopMs * 2, LONGEST_STOP_MS);
    wrongInAll.forget("all");
  };
  /** Open connections of members, by connection id. */
  const connections = new Map<string, string>();
  const isOnline = (userId: string) =>
    [...connections.values()].includes(userId);

  return {
    /** A member's connection opened; true when they just came online. */
    async connected(
      userId: string,
      connectionId: string,
      at = new Date()
    ): Promise<boolean> {
      const cameOnline = !isOnline(userId);
      connections.set(connectionId, userId);
      if (cameOnline) await store.markSeen(userId, at);
      return cameOnline;
    },

    /** A connection closed; true when its member just went offline. */
    async disconnected(
      connectionId: string,
      at = new Date()
    ): Promise<boolean> {
      const userId = connections.get(connectionId);
      if (!userId) return false;
      connections.delete(connectionId);
      if (isOnline(userId)) return false;
      await store.markSeen(userId, at);
      return true;
    },

    /** Every member, whether they are online and when they were last seen. */
    async people(): Promise<FamilyPerson[]> {
      return (await store.listMembers()).map((member) => ({
        ...member,
        online: isOnline(member.id),
      }));
    },

    /** The name a member chose when joining, or null for a non-member. */
    async nameOf(userId: string): Promise<string | null> {
      const members = await store.listMembers();
      return members.find((member) => member.id === userId)?.name ?? null;
    },

    async isMember(userId: string | null): Promise<boolean> {
      if (!userId) return false;
      if (members.has(userId)) return true;
      const member = await store.isMember(userId);
      if (member) members.add(userId);
      return member;
    },

    /** `address` is where the request came from, for the per-address limit. */
    async join(
      userId: string | null,
      code: string,
      nameInput: string,
      at = new Date(),
      address = "unknown"
    ): Promise<FamilyJoinAck> {
      if (!familyCode) return { ok: false, reason: "unavailable" };
      if (!userId) return { ok: false, reason: "not-signed-in" };
      const now = at.getTime();
      if (
        now < stoppedUntil ||
        !wrongByAccount.allows(userId, now) ||
        !wrongByAddress.allows(address, now)
      ) {
        return { ok: false, reason: "too-many-tries" };
      }
      if (!timingSafeEqual(digest(code.trim()), digest(familyCode))) {
        noteWrongCode(userId, address, now);
        return { ok: false, reason: "wrong-code" };
      }
      wrongByAccount.forget(userId);
      const name = nameInput.trim();
      if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
        return { ok: false, reason: "bad-name" };
      }
      if ((await store.addMember(userId, name)) === "name-taken") {
        return { ok: false, reason: "name-taken" };
      }
      members.add(userId);
      return { ok: true };
    },
  };
}

export type Family = ReturnType<typeof createFamily>;

const UNIQUE_VIOLATION = "23505";

/** Members in Supabase, through the server's secret-key client. */
function supabaseFamilyStore(): FamilyStore {
  const players = () => {
    const client = getIdentityClient();
    if (!client) throw new Error("Sign-in is not configured on this server");
    return client.schema("anycard").from("players");
  };
  return {
    async isMember(userId) {
      const { data, error } = await players()
        .select("id")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw new Error(`Family lookup failed: ${error.message}`);
      return data !== null;
    },
    async addMember(userId, name) {
      const { error } = await players().upsert({ id: userId, name });
      if (error?.code === UNIQUE_VIOLATION) return "name-taken";
      if (error) throw new Error(`Joining the family failed: ${error.message}`);
      return "ok";
    },
    async listMembers() {
      const { data, error } = await players()
        .select("id, name, last_seen_at")
        .order("name");
      if (error) throw new Error(`Listing the family failed: ${error.message}`);
      return (data ?? []).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        lastSeenAt:
          typeof row.last_seen_at === "string" ? row.last_seen_at : null,
      }));
    },
    async markSeen(userId, at) {
      const { error } = await players()
        .update({ last_seen_at: at.toISOString() })
        .eq("id", userId);
      if (error)
        throw new Error(`Recording last seen failed: ${error.message}`);
    },
  };
}

let family: Family | null = null;

/**
 * Whether an HTTP request may read family-only routes: 200 for a member's
 * sign-in token (`Authorization: Bearer …`), 401 without a valid one, 403 for
 * an account that has not joined the family.
 */
export async function checkFamilyRequest(
  authorization: string | undefined,
  deps: {
    verify: (token: string) => Promise<{ userId: string } | null>;
    isMember: (userId: string) => Promise<boolean>;
  }
): Promise<200 | 401 | 403> {
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) return 401;
  const identity = await deps.verify(token);
  if (!identity) return 401;
  return (await deps.isMember(identity.userId)) ? 200 : 403;
}

/** The deployment's family, configured from the environment. */
export function getFamily(): Family {
  family ??= createFamily(
    supabaseFamilyStore(),
    getEnvironmentConfig().familyCode
  );
  return family;
}
