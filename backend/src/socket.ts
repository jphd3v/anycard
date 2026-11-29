import { Server, Socket } from "socket.io";
import type {
  FamilyJoinAck,
  FamilyPeople,
  FamilyStatus,
  FamilyTables,
  GameErrorCode,
} from "../../shared/schemas.js";
import {
  AuthRefreshRequestSchema,
  FamilyJoinRequestSchema,
  TABLE_COMMANDS,
  TABLE_REQUESTS,
} from "../../shared/schemas.js";
import { getFamily } from "./identity/family.js";
import { createFamilyChecks } from "./identity/family-checks.js";
import {
  isSupabaseIdentityEnabled,
  verifySupabaseAccessToken,
} from "./identity/supabase-identity.js";
import {
  createTableHost,
  type TableHost,
  type TableTransport,
} from "./session/table-host.js";
import { openTables } from "./session/open-tables.js";
import { phrase, type Text } from "../../shared/phrase.js";
import { clientAddress } from "./util/rate-limit.js";
import {
  FAMILY_REQUIRED,
  createTablePolicy,
  needsFamily,
  type Refusal,
} from "./session/table-policy.js";

/**
 * The socket.io adapter: who each connection is (sign-in and the family),
 * how often it may ask, and the transport the Table host
 * (session/table-host.ts) sends through. What table messages do lives there;
 * this file should stay free of it.
 */

const authRefreshTimestamps = new Map<string, number>();
const AUTH_REFRESH_COOLDOWN_MS = 30_000;
const GUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

const policy = createTablePolicy();

type Emitter = { emit(event: string, ...args: unknown[]): unknown };

/**
 * Errors for players are phrases, translated on their device; a plain string
 * is a technical message the app does not show as it is.
 */
const SIGN_IN_NOT_CHECKED = phrase(
  "Your sign-in could not be checked. Please sign in again."
);

function emitError(target: Emitter, message: Text, code?: GameErrorCode) {
  target.emit("game:error", {
    message,
    source: "app",
    ...(code ? { code } : {}),
  });
}

/** Tells a connection why its message was refused, as it always has. */
function refuse(target: Emitter, refusal: Refusal) {
  if (refusal.channel === "status") {
    target.emit("game:status", {
      message: refusal.message,
      tone: "warning",
      source: "app",
    });
    return;
  }
  emitError(target, refusal.message, refusal.code);
}

function socketAddress(socket: Socket): string {
  return clientAddress(
    socket.handshake.headers["x-forwarded-for"],
    socket.handshake.address
  );
}

function socketString(socket: Socket, key: string): string | null {
  const candidate = (socket.data as Record<string, unknown> | undefined)?.[key];
  return typeof candidate === "string" && candidate.trim().length > 0
    ? candidate
    : null;
}

const getSocketUserId = (socket: Socket) => socketString(socket, "userId");
const getSocketUserName = (socket: Socket) => socketString(socket, "userName");
const getSocketGuestId = (socket: Socket) => socketString(socket, "guestId");

/** With accounts on, only family members play online. */
const isFamilyRequired = () => isSupabaseIdentityEnabled();
const isSocketFamilyMember = (socket: Socket) =>
  (socket.data as Record<string, unknown>).familyMember === true;

/** Member connections share this room and hear who comes and goes. */
const FAMILY_ROOM = "family";

async function sendFamilyPeople(socket: Socket): Promise<void> {
  const people = await getFamily().people();
  socket.nsp
    .to(FAMILY_ROOM)
    .emit("family:people", { people } satisfies FamilyPeople);
}

function sendOpenTables(socket: Socket): void {
  socket.emit("family:tables", {
    tables: openTables(),
  } satisfies FamilyTables);
}

const familyChecks = createFamilyChecks<Socket>();

/** Checks the connection's membership again; game commands wait for it. */
function refreshFamilyStatus(socket: Socket): Promise<void> {
  return familyChecks.track(socket, checkFamilyStatus(socket));
}

async function checkFamilyStatus(socket: Socket): Promise<void> {
  const required = isFamilyRequired();
  const userId = getSocketUserId(socket);
  const member = required ? await getFamily().isMember(userId) : false;
  Object.assign(socket.data as Record<string, unknown>, {
    familyMember: member,
    userName: member && userId ? await getFamily().nameOf(userId) : null,
  });
  socket.emit("family:status", { required, member } satisfies FamilyStatus);
  if (!required) {
    // With sign-in off everyone is family: they see the open tables too.
    await socket.join(FAMILY_ROOM);
    sendOpenTables(socket);
    return;
  }

  if (member && userId) {
    await socket.join(FAMILY_ROOM);
    await getFamily().connected(userId, socket.id);
    // Sent every time, so the connection that just joined gets the list too.
    await sendFamilyPeople(socket);
    sendOpenTables(socket);
  } else if (socket.rooms.has(FAMILY_ROOM)) {
    await socket.leave(FAMILY_ROOM);
    if (await getFamily().disconnected(socket.id)) {
      await sendFamilyPeople(socket);
    }
  }
}

function setSocketIdentity(
  socket: Socket,
  identity: {
    userId?: string | null;
    userName?: string | null;
    guestId?: string;
  }
): void {
  Object.assign(socket.data as Record<string, unknown>, identity);
}

function normalizeGuestId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return GUEST_ID_PATTERN.test(trimmed) ? trimmed : null;
}

/** The Table host's transport: a connection is a socket, a game a room. */
function socketTransport(io: Server): TableTransport {
  const socketOf = (connectionId: string) =>
    io.sockets.sockets.get(connectionId);
  return {
    send: (connectionId, event, ...args) =>
      void io.to(connectionId).emit(event, ...args),
    sendToGame: (gameId, event, ...args) =>
      void io.to(gameId).emit(event, ...args),
    sendToAll: (event, ...args) => void io.emit(event, ...args),
    connectionsIn: async (gameId) =>
      (await io.in(gameId).fetchSockets()).map((socket) => socket.id),
    enterRoom: async (connectionId, gameId) => {
      await socketOf(connectionId)?.join(gameId);
    },
    leaveRoom: (connectionId, gameId) => {
      Promise.resolve(socketOf(connectionId)?.leave(gameId)).catch(
        (error: unknown) => console.error("Failed to leave room", error)
      );
    },
    isInRoom: (connectionId, gameId) =>
      socketOf(connectionId)?.rooms.has(gameId) ?? false,
    closeRoom: (gameId) => io.in(gameId).socketsLeave(gameId),
  };
}

export function initSocket(server: Server): TableHost {
  let lastOpenTables = "";
  /** Tells the family about open tables, when the list changed. */
  const refreshOpenTables = () => {
    const tables = openTables();
    const serialized = JSON.stringify(tables);
    if (serialized === lastOpenTables) return;
    lastOpenTables = serialized;
    server
      .to(FAMILY_ROOM)
      .emit("family:tables", { tables } satisfies FamilyTables);
  };

  const host = createTableHost({
    transport: socketTransport(server),
    identityOf: (connectionId) => {
      const socket = server.sockets.sockets.get(connectionId);
      return socket
        ? {
            userId: getSocketUserId(socket),
            userName: getSocketUserName(socket),
            guestId: getSocketGuestId(socket),
          }
        : { userId: null, userName: null, guestId: null };
    },
    openTablesChanged: refreshOpenTables,
  });

  server.use((socket, next) => {
    const authenticate = async () => {
      const authPayload = socket.handshake.auth as {
        token?: unknown;
        guestId?: unknown;
      } | null;

      const guestId = normalizeGuestId(authPayload?.guestId);
      if (guestId) setSocketIdentity(socket, { guestId });

      const token =
        authPayload && typeof authPayload.token === "string"
          ? authPayload.token
          : "";
      if (!token.trim() || !isSupabaseIdentityEnabled()) {
        next();
        return;
      }

      const verified = await verifySupabaseAccessToken(token);
      if (!verified) {
        next(new Error("Invalid authentication token"));
        return;
      }
      setSocketIdentity(socket, { userId: verified.userId });
      next();
    };
    authenticate().catch((error: unknown) =>
      next(error instanceof Error ? error : new Error("Authentication failed"))
    );
  });

  server.on("connection", (socket: Socket) => {
    void familyChecks.track(
      socket,
      checkFamilyStatus(socket).catch((error: unknown) =>
        console.error("[family] Membership check failed", error)
      )
    );

    socket.use((_packet, next) => {
      const refusal = policy.takeEvent(socket.id);
      if (!refusal) {
        next();
        return;
      }
      refuse(socket, refusal);
    });

    socket.use(([event], next) => {
      const gated = isFamilyRequired() && needsFamily(event);
      if (!gated) {
        next();
        return;
      }
      // A reloaded page rejoins its seat before its membership is known.
      void familyChecks.settled(socket).then(() => {
        if (isSocketFamilyMember(socket)) {
          next();
          return;
        }
        refuse(socket, FAMILY_REQUIRED);
      });
    });

    /**
     * Listens for `event`; a handler that throws or rejects is logged, so one
     * bad message never takes the server down.
     */
    const on = (
      event: string,
      handler: (...args: unknown[]) => void | Promise<void>
    ) => {
      const fail = (error: unknown) =>
        console.error("[socket] %s failed", event, error);
      socket.on(event, (...args: unknown[]) => {
        try {
          Promise.resolve(handler(...args)).catch(fail);
        } catch (error) {
          fail(error);
        }
      });
    };

    on("family:join", async (payload, cb) => {
      if (typeof cb !== "function") return;
      const parsed = FamilyJoinRequestSchema.safeParse(payload);
      if (!parsed.success) {
        cb({ ok: false, reason: "bad-name" } satisfies FamilyJoinAck);
        return;
      }
      try {
        // A sign-in just made may still be checked.
        await familyChecks.settled(socket);
        const result = await getFamily().join(
          getSocketUserId(socket),
          parsed.data.code,
          parsed.data.name,
          new Date(),
          socketAddress(socket)
        );
        if (result.ok) await refreshFamilyStatus(socket);
        cb(result);
      } catch (error) {
        console.error("[family] Joining failed", error);
        cb({ ok: false, reason: "unavailable" } satisfies FamilyJoinAck);
      }
    });

    // Signing in reaches the server as a refresh whose token is checked with
    // Supabase; family:join and game commands sent meanwhile wait for it.
    const refreshIdentity = async (raw: unknown) => {
      if (!isSupabaseIdentityEnabled()) return;
      const parsed = AuthRefreshRequestSchema.safeParse(raw ?? null);
      if (!parsed.success) {
        emitError(socket, "Invalid authentication refresh");
        return;
      }

      const existingUserId = getSocketUserId(socket);
      const token = parsed.data?.token ?? "";
      const refreshedGuestId = normalizeGuestId(parsed.data?.guestId);
      if (refreshedGuestId)
        setSocketIdentity(socket, { guestId: refreshedGuestId });

      if (!token.trim()) {
        // Authenticated -> guest downgrade (e.g. sign-out on the client).
        setSocketIdentity(socket, { userId: null, userName: null });
        await refreshFamilyStatus(socket);
        host.signedOut(socket.id);
        return;
      }

      const now = Date.now();
      const lastRefresh = authRefreshTimestamps.get(socket.id) ?? 0;
      if (now - lastRefresh < AUTH_REFRESH_COOLDOWN_MS) {
        emitError(socket, "Token refresh too frequent");
        return;
      }
      authRefreshTimestamps.set(socket.id, now);

      const verified = await verifySupabaseAccessToken(token);
      if (!verified) {
        emitError(socket, SIGN_IN_NOT_CHECKED);
        socket.disconnect(true);
        return;
      }
      if (existingUserId && existingUserId !== verified.userId) {
        emitError(socket, SIGN_IN_NOT_CHECKED);
        socket.disconnect(true);
        return;
      }

      setSocketIdentity(socket, { userId: verified.userId });
      await refreshFamilyStatus(socket);
      host.identityChanged(socket.id);
    };
    on("auth:refresh", (raw) =>
      familyChecks.track(socket, refreshIdentity(raw))
    );

    on("disconnect", () => {
      authRefreshTimestamps.delete(socket.id);
      policy.forget(socket.id);
      if (isFamilyRequired()) {
        void getFamily()
          .disconnected(socket.id)
          .then((wentOffline) =>
            wentOffline ? sendFamilyPeople(socket) : undefined
          )
          .catch((error: unknown) =>
            console.error("[family] Recording a departure failed", error)
          );
      }
      host.connectionLost(socket.id);
    });

    for (const event of TABLE_COMMANDS) {
      on(event, async (...args) => {
        const refusal = policy.takeCommand(
          event,
          socket.id,
          socketAddress(socket)
        );
        if (refusal) {
          refuse(socket, refusal);
          return;
        }
        await host.command(socket.id, event, args);
      });
    }

    on("game:get-log", (raw, cb) => {
      const ack = host.request(socket.id, "game:get-log", raw);
      // An old client without a callback hears the log as an event.
      if (typeof cb === "function") cb(ack);
      else socket.emit("game:log", ack);
    });

    for (const event of TABLE_REQUESTS) {
      if (event === "game:get-log") continue;
      on(event, (payload, cb) => {
        if (typeof cb === "function")
          cb(host.request(socket.id, event, payload));
      });
    }
  });

  return host;
}
