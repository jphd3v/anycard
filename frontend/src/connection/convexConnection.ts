import type { ConvexReactClient } from "convex/react";
import { ConvexError } from "convex/values";
import type { FunctionReference } from "convex/server";
import {
  PRESENCE_HEARTBEAT_MS,
  type CommandOutcome,
  type TableSnapshot,
  type ViewResult,
} from "../../../shared/online-table";
import {
  GameErrorCodeSchema,
  type ClientIntent,
  type FamilyPerson,
  type GameErrorPayload,
  type OpenTable,
} from "../../../shared/schemas";
import { convexApi } from "./convexApi";
import { onlineAuth } from "./onlineAuth";
import {
  REQUEST_DESCRIPTIONS,
  parseAck,
  parseServerEvent,
  type ServerCommands,
  type ServerConnection,
  type ServerEvent,
  type ServerRequests,
  type StartGameOptions,
} from "./serverConnection";

const REQUEST_TIMEOUT_MS = 10000;

/** The table being shown, and what of it has been shown. */
type Watch = {
  gameId: string;
  stop: () => void;
  latest: ViewResult | undefined;
  /** The state version last shown; null before the first. */
  version: number | null;
  restarts: number | null;
  seatsJson: string | null;
  /** The table message last seen; undefined before the first snapshot. */
  noticeId: number | null | undefined;
};

const errorCode = (code: unknown) => {
  const parsed = GameErrorCodeSchema.safeParse(code);
  return parsed.success ? { code: parsed.data } : {};
};

/** How long a first connection may take before the server counts as out of reach. */
const FIRST_CONNECT_MS = 8000;

/**
 * The Convex adapter. A reactive query of the table, as its viewer sees it,
 * becomes `game:seats` and `game:state` events; commands are mutations, and a
 * refused one is reported as the server reported it. The connection counts as
 * up once the WebSocket is open and the sign-in has settled. While up, a
 * member's app sends heartbeats, so others see them here and at their table.
 */
export function createConvexConnection(
  client: ConvexReactClient
): ServerConnection {
  const listeners = new Set<(event: ServerEvent) => void>();
  let up = false;
  let watch: Watch | null = null;
  let familyStatus: { required: boolean; member: boolean } | null = null;
  const held: (() => void)[] = [];
  // `randomUUID` needs a secure origin; a LAN dev server isn't one.
  const sessionId = Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    (b) => b.toString(16).padStart(2, "0")
  ).join("");

  const emit = (name: string, payload?: unknown) => {
    const event = parseServerEvent(name, payload);
    if (!event) {
      console.warn("[convex] Ignoring malformed payload", name, payload);
      return;
    }
    for (const listener of [...listeners]) listener(event);
  };
  const whenUp = (command: () => void) => {
    if (up) command();
    else held.push(command);
  };

  const reportError = (payload: GameErrorPayload) =>
    emit("game:error", payload);
  const reportFailure = (error: unknown) => {
    const data =
      error instanceof ConvexError
        ? (error.data as { code?: unknown; message?: unknown })
        : null;
    console.warn("[convex] Command failed", error);
    reportError({
      message:
        typeof data?.message === "string"
          ? data.message
          : "Something went wrong. Try again.",
      source: "app",
      ...errorCode(data?.code),
    });
  };
  const report = (outcome: CommandOutcome) => {
    if (outcome.ok) return;
    if (outcome.kind === "invalid") {
      emit("game:validation", {
        valid: false,
        reason: outcome.reason,
        nextPlayer: null,
        source: "engine",
      });
    } else if (outcome.kind === "engine") {
      reportError({ message: outcome.message, source: "engine" });
    } else {
      reportError({
        message: outcome.message,
        source: "app",
        ...errorCode(outcome.code),
      });
    }
  };
  const command = <Ref extends FunctionReference<"mutation">>(
    ref: Ref,
    args: Ref["_args"]
  ) =>
    whenUp(() => {
      client
        .mutation(ref, args)
        .then((outcome) => report(outcome as CommandOutcome), reportFailure);
    });

  const show = (current: Watch) => {
    const result = current.latest;
    if (!up || !result) return;
    if (!result.ok) {
      reportError({
        message: result.message,
        source: "app",
        ...errorCode(result.code),
      });
      return;
    }
    const snapshot = JSON.parse(result.snapshotJson) as TableSnapshot;
    const seatsJson = JSON.stringify(snapshot.seats);
    if (seatsJson !== current.seatsJson) {
      current.seatsJson = seatsJson;
      emit("game:seats", snapshot.seats);
    }
    // A game started again from its deal: its log starts over too.
    if (current.restarts !== null && snapshot.restarts !== current.restarts) {
      current.version = null;
      emit("game:ended");
    }
    current.restarts = snapshot.restarts;
    // A message for the table is news only once the table is showing.
    const noticeId = snapshot.notice?.id ?? null;
    if (current.noticeId !== undefined && noticeId !== current.noticeId) {
      if (snapshot.notice) {
        emit("game:status", {
          message: snapshot.notice.message,
          tone: "info",
          source: "app",
        });
      }
    }
    current.noticeId = noticeId;
    const shown = current.version;
    const newer =
      shown === null
        ? []
        : snapshot.changes.filter((change) => change.version > shown);
    // Changes the client saw from the start play out; after a gap too long
    // for the buffer, the table snaps to the new state.
    const played = newer[0]?.from === shown ? newer : [];
    const viewEvents = played.flatMap((change) => change.viewEvents);
    const fatalErrors = played.flatMap((change) => change.fatalErrors);
    const actionIsNew = newer.some(
      (change) => change.version === snapshot.version
    );
    current.version = snapshot.version;
    emit("game:state", {
      ...snapshot.view,
      ...(viewEvents.length > 0 ? { lastViewEvents: viewEvents } : {}),
      ...(fatalErrors.length > 0 ? { lastFatalErrors: fatalErrors } : {}),
      ...(snapshot.lastAction && actionIsNew
        ? { lastAction: snapshot.lastAction }
        : {}),
    });
  };

  const heartbeat = () => {
    if (!up || !familyStatus?.member) return;
    client
      .mutation(convexApi.presence.heartbeat, {
        sessionId,
        ...(watch ? { gameId: watch.gameId } : {}),
      })
      .catch((error: unknown) =>
        console.warn("[convex] Heartbeat failed", error)
      );
  };
  setInterval(heartbeat, PRESENCE_HEARTBEAT_MS);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") heartbeat();
    });
    window.addEventListener("pagehide", () => {
      if (!up || !familyStatus?.member) return;
      void client
        .mutation(convexApi.presence.disconnect, { sessionId })
        .catch(() => {});
    });
  }

  const stopWatching = () => {
    if (!watch) return;
    watch.stop();
    watch = null;
    heartbeat();
  };
  const watchGame = (gameId: string) => {
    if (watch?.gameId === gameId) {
      // Shown again from scratch, as after a reconnect.
      watch.version = null;
      watch.seatsJson = null;
      show(watch);
      return;
    }
    watch?.stop();
    const query = client.watchQuery(convexApi.games.view, { gameId });
    const current: Watch = {
      gameId,
      stop: () => {},
      latest: undefined,
      version: null,
      restarts: null,
      seatsJson: null,
      noticeId: undefined,
    };
    const update = () => {
      try {
        current.latest = query.localQueryResult();
      } catch (error) {
        reportFailure(error);
        return;
      }
      show(current);
    };
    current.stop = query.onUpdate(update);
    watch = current;
    heartbeat();
    update();
  };

  const follow = <Result>(
    ref: FunctionReference<"query", "public", Record<string, never>, Result>,
    onValue: (value: Result) => void
  ) => {
    const query = client.watchQuery(ref, {});
    const update = () => {
      try {
        const value = query.localQueryResult();
        if (value !== undefined) onValue(value);
      } catch (error) {
        console.warn("[convex] Query failed", error);
      }
    };
    query.onUpdate(update);
    update();
  };
  follow(convexApi.family.status, ({ required, member }) => {
    const joined = member && !familyStatus?.member;
    familyStatus = { required, member };
    if (joined) heartbeat();
    if (up) emit("family:status", familyStatus);
  });
  let familyPeople: FamilyPerson[] | null = null;
  follow(convexApi.family.people, (people) => {
    familyPeople = people;
    if (up) emit("family:people", { people });
  });
  let openTables: OpenTable[] | null = null;
  follow(convexApi.lobby.openTables, (tables) => {
    openTables = tables;
    if (up) emit("family:tables", { tables });
  });

  const setUp = () => {
    const next =
      client.connectionState().isWebSocketConnected && onlineAuth.settled();
    if (next === up) return;
    up = next;
    emit(up ? "connect" : "disconnect");
    if (!up) return;
    if (familyStatus) emit("family:status", familyStatus);
    if (familyPeople) emit("family:people", { people: familyPeople });
    if (openTables) emit("family:tables", { tables: openTables });
    heartbeat();
    if (watch) {
      watch.version = null;
      watch.seatsJson = null;
      show(watch);
    }
    for (const command of held.splice(0)) command();
  };
  client.subscribeToConnectionState(setUp);
  onlineAuth.subscribe(setUp);
  // `setUp` reports only changes, so a client that never connects would stay
  // "connecting"; say once that the server is out of reach.
  setTimeout(() => {
    if (!up) emit("disconnect");
  }, FIRST_CONNECT_MS);

  const send = <K extends keyof ServerCommands>(
    name: K,
    ...args: ServerCommands[K]
  ) => {
    switch (name) {
      case "game:start": {
        const [rulesId, seed, options] = args as [
          string,
          string | undefined,
          StartGameOptions | undefined,
        ];
        whenUp(() => {
          client
            .mutation(convexApi.games.start, {
              rulesId,
              ...(seed ? { seed } : {}),
              ...(options?.seatId ? { seatId: options.seatId } : {}),
              ...(options?.bots ? { bots: true } : {}),
            })
            .then((started) => {
              emit("game:start:success", started);
              watchGame(started.gameId);
            }, reportFailure);
        });
        return;
      }
      case "game:join": {
        const [{ gameId, playerId }] = args as ServerCommands["game:join"];
        watchGame(gameId);
        command(convexApi.games.join, { gameId, seatId: playerId });
        return;
      }
      case "game:watch": {
        const [{ gameId }] = args as ServerCommands["game:watch"];
        watchGame(gameId);
        return;
      }
      case "game:leave":
        stopWatching();
        return;
      case "game:intent": {
        const [intent] = args as [ClientIntent];
        command(convexApi.games.submitIntent, { intent });
        return;
      }
      case "game:set-seat-ai": {
        const [seat] = args as ServerCommands["game:set-seat-ai"];
        command(convexApi.games.setSeatBotFlag, seat);
        return;
      }
      case "game:reset": {
        const [gameId] = args as ServerCommands["game:reset"];
        command(convexApi.games.reset, { gameId });
        return;
      }
      case "game:reset-seed": {
        const [{ gameId, seed }] = args as ServerCommands["game:reset-seed"];
        command(convexApi.games.reset, { gameId, seed });
        return;
      }
      case "game:take-back": {
        const [{ gameId }] = args as ServerCommands["game:take-back"];
        command(convexApi.games.takeBack, { gameId });
        return;
      }
      case "game:fill-with-bots": {
        const [{ gameId }] = args as ServerCommands["game:fill-with-bots"];
        command(convexApi.games.fillWithBots, { gameId });
        return;
      }
    }
  };

  const request = <K extends keyof ServerRequests>(
    name: K,
    payload: ServerRequests[K]["payload"]
  ): Promise<ServerRequests[K]["ack"]> => {
    const answer = (): Promise<unknown> => {
      if (name === "family:join") {
        return client.mutation(
          convexApi.family.join,
          payload as ServerRequests["family:join"]["payload"]
        );
      }
      if (name === "game:get-log") {
        return client.query(convexApi.history.log, {
          gameId: (payload as ServerRequests["game:get-log"]["payload"]).gameId,
        });
      }
      return Promise.resolve({
        ok: false,
        message: "This game isn't available.",
      });
    };
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Timed out while ${REQUEST_DESCRIPTIONS[name]}`));
      }, REQUEST_TIMEOUT_MS);
      answer()
        .then((raw) => resolve(parseAck(name, raw)), reject)
        .finally(() => clearTimeout(timeout));
    });
  };

  return {
    connect: setUp,
    send,
    request,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
