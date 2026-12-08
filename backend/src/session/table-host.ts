import { isOver } from "../../../shared/outcome.js";
import type {
  ClientIntent,
  GameDefinitionAck,
  GameErrorCode,
  GameLogFetchAck,
  GamesListAck,
  TableCommand,
  TableEvent,
  TableRequest,
} from "../../../shared/schemas.js";
import {
  ClientIntentSchema,
  GameDefinitionRequestSchema,
  GameJoinRequestSchema,
  GameRefRequestSchema,
  GameStartArgsSchema,
  ResetSeedRequestSchema,
  SetSeatAiRequestSchema,
} from "../../../shared/schemas.js";
import { getGameHistory, projectState } from "../state.js";
import { maybeScheduleAiTurn } from "../ai/ai-scheduler.js";
import { GAME_PLUGINS } from "../rules/registry.js";
import { buildDeterministicGameLog } from "../game-log.js";
import { listGames, loadGameDefinition } from "../game-definitions.js";
import {
  resetGame,
  submitIntent,
  type IntentRejection,
} from "./intent-pipeline.js";
import { setSessionNotifier, type RecentChange } from "./notifier.js";
import { projectUpdate } from "./viewer-projection.js";
import {
  getConnection,
  hasAccess,
  updateIdentity,
  viewerIdFor,
} from "./presence.js";
import { createTable, onTableClosed } from "./tables.js";
import * as seating from "./seating.js";
import { dealWhenFull } from "./open-tables.js";
import { takeBackLastPersonMove } from "./saved-games.js";
import { stopAwayTurn, watchAwayTurn } from "./away-turns.js";
import { authorizeRestart, intentAuthorizer } from "./table-actions.js";
import { phrase, seatRef, type Text } from "../../../shared/phrase.js";

/**
 * The Table host: what every table command and request does, for whichever
 * transport carries it. The server's socket adapter and the offline worker
 * both hand it a parsed-or-not message and the connection that sent it; it
 * runs Seating, Table actions and the Intent pipeline and says what to send
 * to whom through the transport. Who the connection is, whether it may play
 * at all (the family) and how often it may ask (rate limits) stay with the
 * adapter.
 */

/** Where messages go: one connection, a game's room, or everyone. */
export type TableTransport = {
  send(connectionId: string, event: TableEvent, ...args: unknown[]): void;
  sendToGame(gameId: string, event: TableEvent, ...args: unknown[]): void;
  sendToAll(event: TableEvent, ...args: unknown[]): void;
  /** The connections in the game's room now. */
  connectionsIn(gameId: string): Promise<string[]>;
  enterRoom(connectionId: string, gameId: string): Promise<void>;
  leaveRoom(connectionId: string, gameId: string): void;
  isInRoom(connectionId: string, gameId: string): boolean;
  /** Takes every connection out of the game's room. */
  closeRoom(gameId: string): void;
};

/** Why a game can't be opened: it is gone, or its save can't be read. */
export type GameNotFound = { message: Text; code: GameErrorCode };

export type TableHostOptions = {
  transport: TableTransport;
  /** Who the connection is, for holding seats. */
  identityOf(connectionId: string): seating.SeatingIdentity;
  /**
   * Brings a game that isn't in memory back, or says why it can't be found.
   * By default a game is found only while it is in memory.
   */
  findGame?(gameId: string): Promise<GameNotFound | null>;
  /** The id of a new game; the server's kind by default. */
  newGameId?(): string;
  /** Whether seats name who holds them; on a device there is one person. */
  ownerLabels?: boolean;
  /** Seats or games changed in a way that may change the open tables. */
  openTablesChanged?(): void;
  /** How long a turn waits for a person who is away; tests shorten it. */
  awayTurnMs?: number;
};

export type TableHost = {
  /** A message with no answer; an unknown name is logged and ignored. */
  command(connectionId: string, name: string, args: unknown[]): Promise<void>;
  /** A message answered with an ack, or undefined for an unknown one. */
  request(connectionId: string, name: string, payload: unknown): unknown;
  /** The connection is gone; its seats stay their holders'. */
  connectionLost(connectionId: string): void;
  /** The connection signed out: it leaves the table it was at. */
  signedOut(connectionId: string): void;
  /** Who the connection is changed (it signed in); its seat picture follows. */
  identityChanged(connectionId: string): void;
};

const GAME_GONE = phrase("This game can no longer be found.");

/**
 * Creates the host and installs it as the session's notifier, so engine and
 * AI messages reach this transport. One host per process.
 */
export function createTableHost(options: TableHostOptions): TableHost {
  const {
    transport,
    identityOf,
    newGameId,
    ownerLabels = true,
    openTablesChanged = () => {},
    awayTurnMs,
  } = options;
  const findGame =
    options.findGame ??
    (async (gameId: string): Promise<GameNotFound | null> =>
      projectState(gameId)
        ? null
        : { message: GAME_GONE, code: "game-not-found" });
  const labels = { ownerLabels };

  const errorTo = (
    send: (event: TableEvent, ...args: unknown[]) => void,
    message: Text,
    code?: GameErrorCode
  ) =>
    send("game:error", { message, source: "app", ...(code ? { code } : {}) });
  const toConnection =
    (connectionId: string) =>
    (event: TableEvent, ...args: unknown[]) =>
      transport.send(connectionId, event, ...args);
  const toGame =
    (gameId: string) =>
    (event: TableEvent, ...args: unknown[]) =>
      transport.sendToGame(gameId, event, ...args);

  /** Delivers the current state to every viewer; never changes the game. */
  function deliverState(gameId: string, change?: RecentChange): void {
    const state = projectState(gameId);
    if (!state) {
      console.error("Game not found for broadcast:", { gameId });
      return;
    }
    const update = projectUpdate(state, change, labels);
    transport
      .connectionsIn(gameId)
      .then((connectionIds) => {
        for (const connectionId of connectionIds) {
          // The connection may have moved on since it was in the room.
          const connection = getConnection(connectionId);
          if (!connection || connection.gameId !== gameId) continue;
          try {
            transport.send(
              connectionId,
              "game:state",
              update.forViewer(connection)
            );
          } catch (error) {
            console.error(
              "Failed to send state:",
              { connectionId, gameId },
              error
            );
          }
        }
      })
      .catch((error: unknown) =>
        console.error("Failed to broadcast state", error)
      );
    // A finished game is no longer open.
    if (isOver(state)) openTablesChanged();
    watchAwayTurn(gameId, letBotPlayAwaySeat, awayTurnMs);
  }

  /** The turn waited too long for a person who is away: a bot plays for them. */
  function letBotPlayAwaySeat(gameId: string, seatId: string): void {
    void seating
      .setBot({ gameId, seatId, bot: true })
      .then((outcome) => {
        if (!outcome.ok) return;
        transport.sendToGame(gameId, "game:status", {
          message: phrase("A bot plays for {player} until they are back.", {
            player: seatRef(seatId),
          }),
          tone: "info",
          source: "app",
        });
        seatsChanged(gameId);
        maybeScheduleAiTurn(gameId);
      })
      .catch((error: unknown) =>
        console.error("Failed to hand an away seat to a bot", error)
      );
  }

  const seatStatus = (gameId: string) => seating.seatStatus(gameId, labels);

  /** Seats changed: who sits where, and whether they are here, for everyone. */
  function seatsChanged(gameId: string): void {
    openTablesChanged();
    if (!projectState(gameId)) return;
    transport.sendToGame(gameId, "game:seats", seatStatus(gameId));
    deliverState(gameId);
  }

  function sendRejection(connectionId: string, rejection: IntentRejection) {
    if (rejection.kind === "error") {
      errorTo(toConnection(connectionId), rejection.message, rejection.code);
      return;
    }
    if (rejection.kind === "invalid") {
      transport.send(connectionId, "game:validation", {
        valid: false,
        reason: rejection.reason,
        nextPlayer: null,
        source: "engine",
      });
      transport.send(connectionId, "game:invalid", {
        reason: rejection.reason,
      });
    }
    // "engine" rejections were already reported to the whole room.
  }

  setSessionNotifier({
    stateChanged: deliverState,
    gameRestarted: (gameId) => {
      transport.sendToGame(gameId, "game:seats", seatStatus(gameId));
      transport.sendToGame(gameId, "game:ended");
      deliverState(gameId);
    },
    engineWarning: (gameId, message) =>
      transport.sendToGame(gameId, "game:status", {
        message,
        tone: "warning",
        source: "engine",
      }),
    workFailed: (gameId, message) => errorTo(toGame(gameId), message),
    status: (gameId, message, tone, source) => {
      const payload = { message, tone, source };
      if (gameId === null) transport.sendToAll("game:status", payload);
      else transport.sendToGame(gameId, "game:status", payload);
    },
  });

  onTableClosed((gameId) => {
    stopAwayTurn(gameId);
    errorTo(toGame(gameId), GAME_GONE, "game-not-found");
    transport.closeRoom(gameId);
    openTablesChanged();
  });

  const commands: Record<
    TableCommand,
    (connectionId: string, args: unknown[]) => Promise<void> | void
  > = {
    async "game:start"(connectionId, args) {
      const error = (message: Text) =>
        errorTo(toConnection(connectionId), message);
      const parsed = GameStartArgsSchema.safeParse([args[0], args[1], args[2]]);
      if (!parsed.success) {
        error("Invalid start payload");
        return;
      }
      const [rulesId, seed, options] = parsed.data;
      try {
        const created = createTable(rulesId, seed ?? undefined, newGameId?.());
        if (!created.ok) {
          console.warn("[game:start] Refused:", created.message);
          transport.send(connectionId, "game:status", {
            message: phrase(
              "The server is busy right now. Try again in a little while."
            ),
            tone: "warning",
            source: "app",
          });
          return;
        }

        const { gameId, state } = created;
        // A game against bots seats its starter in the first seat by default.
        const seatId =
          options?.seatId ?? (options?.bots ? state.players[0]?.id : undefined);
        if (seatId) {
          const seated = seating.takeSeat(connectionId, {
            gameId,
            seatId,
            identity: identityOf(connectionId),
          });
          if (!seated.ok) {
            errorTo(toConnection(connectionId), seated.message, seated.code);
            return;
          }
          if (seated.left) seatsChanged(seated.left);
          if (options?.bots) await seating.fillWithBots(connectionId, gameId);
        }
        transport.send(connectionId, "game:start:success", {
          gameId,
          rulesId: state.rulesId,
          seed: state.seed,
          ...(seatId ? { seatId } : {}),
        });

        // Without a seat the creator joins as a viewer and may sit later.
        await transport.enterRoom(connectionId, gameId);
        if (!seatId) {
          transport.send(connectionId, "game:seats", seatStatus(gameId));
          return;
        }
        seatsChanged(gameId);
      } catch (caught) {
        console.error("Error starting game", caught);
        error(phrase("The game could not be started."));
      }
    },

    async "game:watch"(connectionId, [raw]) {
      const send = toConnection(connectionId);
      const parsed = GameRefRequestSchema.safeParse(raw);
      if (!parsed.success) {
        // An address that names no valid game names no game to find.
        errorTo(send, GAME_GONE, "game-not-found");
        return;
      }
      const { gameId } = parsed.data;
      const missing = await findGame(gameId);
      if (missing) {
        errorTo(send, missing.message, missing.code);
        return;
      }
      const { stoppedWatching } = seating.watch(connectionId, gameId);
      if (stoppedWatching) transport.leaveRoom(connectionId, stoppedWatching);
      await transport.enterRoom(connectionId, gameId);
      transport.send(connectionId, "game:seats", seatStatus(gameId));
      maybeScheduleAiTurn(gameId);
    },

    async "game:join"(connectionId, [raw]) {
      const send = toConnection(connectionId);
      const parsed = GameJoinRequestSchema.safeParse(raw);
      if (!parsed.success) {
        errorTo(send, "Invalid join payload", "join-rejected");
        return;
      }
      const { gameId, playerId } = parsed.data;
      const missing = await findGame(gameId);
      if (missing) {
        errorTo(send, missing.message, missing.code);
        return;
      }
      // A bot that stood in for the person while they were away steps aside.
      await seating.returnToHolder({
        gameId,
        seatId: playerId,
        identity: identityOf(connectionId),
      });
      const outcome = seating.takeSeat(connectionId, {
        gameId,
        seatId: playerId,
        identity: identityOf(connectionId),
      });
      if (!outcome.ok) {
        errorTo(send, outcome.message, outcome.code);
        if (outcome.resendSeats) send("game:seats", seatStatus(gameId));
        return;
      }

      await transport.enterRoom(connectionId, gameId);
      if (outcome.stoppedWatching) {
        transport.leaveRoom(connectionId, outcome.stoppedWatching);
      }
      if (outcome.displaced) {
        transport.leaveRoom(outcome.displaced, gameId);
        transport.send(outcome.displaced, "game:status", {
          message: phrase(
            "You opened this game somewhere else, so it moved there."
          ),
          tone: "warning",
          source: "app",
        });
      }
      if (outcome.left) seatsChanged(outcome.left);

      if (!projectState(gameId)) {
        errorTo(send, GAME_GONE, "game-not-found");
        return;
      }

      seatsChanged(gameId);
      maybeScheduleAiTurn(gameId);
      // The last person to sit down at a table with people starts it; a
      // game against bots is dealt by its player once their table shows.
      await dealWhenFull(gameId, 2);
    },

    "game:leave"(connectionId) {
      const left = seating.leave(connectionId);
      if (left.left) transport.leaveRoom(connectionId, left.left);
      left.seatsChanged.forEach(seatsChanged);
    },

    async "game:fill-with-bots"(connectionId, [raw]) {
      const send = toConnection(connectionId);
      const parsed = GameRefRequestSchema.safeParse(raw);
      if (!parsed.success) {
        errorTo(send, "Invalid payload");
        return;
      }
      const { gameId } = parsed.data;
      const outcome = await seating.fillWithBots(connectionId, gameId);
      if (!outcome.ok) {
        errorTo(send, outcome.message, outcome.code);
        return;
      }
      seatsChanged(gameId);
      maybeScheduleAiTurn(gameId);
      await dealWhenFull(gameId, 1);
    },

    async "game:intent"(connectionId, [raw]) {
      const parsed = ClientIntentSchema.safeParse(raw);
      if (!parsed.success) {
        errorTo(toConnection(connectionId), "Invalid intent payload");
        return;
      }
      const intent: ClientIntent = parsed.data;
      const outcome = await submitIntent(
        intent,
        intentAuthorizer(connectionId)
      );
      if (!outcome.ok) sendRejection(connectionId, outcome);
    },

    async "game:set-seat-ai"(connectionId, [raw]) {
      const send = toConnection(connectionId);
      const parsed = SetSeatAiRequestSchema.safeParse(raw);
      if (!parsed.success) {
        errorTo(send, "Invalid AI toggle payload");
        return;
      }
      const { gameId, seatId, bot } = parsed.data;
      // Only someone seated at the table hands seats to bots or back.
      if (getConnection(connectionId)?.gameId !== gameId) {
        errorTo(send, phrase("You aren't at this table."), "not-joined");
        return;
      }
      const outcome = await seating.setBot({ gameId, seatId, bot });
      if (!outcome.ok) {
        errorTo(send, outcome.message, outcome.code);
        return;
      }
      seatsChanged(gameId);
      // A seat handed to a bot mid-turn moves right away.
      if (outcome.scheduleAi) maybeScheduleAiTurn(gameId);
    },

    async "game:reset"(connectionId, [raw]) {
      const parsed = GameRefRequestSchema.shape.gameId.safeParse(raw);
      if (!parsed.success) {
        errorTo(toConnection(connectionId), "Invalid reset payload");
        return;
      }
      await restart(
        connectionId,
        parsed.data,
        undefined,
        "Failed to reset game"
      );
    },

    async "game:reset-seed"(connectionId, [raw]) {
      const parsed = ResetSeedRequestSchema.safeParse(raw);
      if (!parsed.success) {
        errorTo(toConnection(connectionId), "Invalid reset seed payload");
        return;
      }
      const { gameId, seed } = parsed.data;
      await restart(
        connectionId,
        gameId,
        seed,
        "Failed to reset game with new seed"
      );
    },

    async "game:take-back"(connectionId, [raw]) {
      const send = toConnection(connectionId);
      const parsed = GameRefRequestSchema.safeParse(raw);
      if (!parsed.success) {
        errorTo(send, "Invalid payload");
        return;
      }
      const { gameId } = parsed.data;
      const authorized = authorizeRestart(connectionId, gameId);
      if (!authorized.ok) {
        errorTo(send, authorized.message, authorized.code);
        return;
      }
      if (!(await takeBackLastPersonMove(gameId))) {
        errorTo(send, phrase("There is no move to take back."));
        return;
      }
      seatsChanged(gameId);
    },
  };

  async function restart(
    connectionId: string,
    gameId: string,
    seed: string | undefined,
    failureMessage: string
  ): Promise<void> {
    const send = toConnection(connectionId);
    try {
      const authorized = authorizeRestart(connectionId, gameId);
      if (!authorized.ok) {
        errorTo(send, authorized.message, authorized.code);
        return;
      }
      if (!(await resetGame(gameId, seed))) {
        errorTo(send, GAME_GONE, "game-not-found");
      }
    } catch (error) {
      console.error("[game:reset] failed", { gameId, error });
      errorTo(send, failureMessage);
    }
  }

  function gameLog(connectionId: string, payload: unknown): GameLogFetchAck {
    const parsed = GameRefRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return { ok: false, message: "Invalid game log payload" };
    }
    const { gameId } = parsed.data;
    // A connection can be in the room before it watches or sits down.
    const mayRead =
      hasAccess(connectionId, gameId) ||
      (!getConnection(connectionId) &&
        transport.isInRoom(connectionId, gameId));
    if (!mayRead) {
      return { ok: false, message: "You are not joined to this game" };
    }
    const history = getGameHistory(gameId);
    if (!history) return { ok: false, message: "Game not found" };
    const { initialState, events, ...journal } = history;
    return {
      ok: true,
      gameId,
      generatedAt: new Date().toISOString(),
      entries: buildDeterministicGameLog(
        initialState,
        events,
        GAME_PLUGINS[initialState.rulesId],
        { ...journal, viewerId: viewerIdFor(connectionId, gameId) }
      ),
    };
  }

  function gameDefinition(payload: unknown): GameDefinitionAck {
    const parsed = GameDefinitionRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return { ok: false, message: "Invalid game definition payload" };
    }
    const { rulesId } = parsed.data;
    try {
      return loadGameDefinition(rulesId);
    } catch (error) {
      console.error("[game:definition] Failed to load", { rulesId, error });
      return { ok: false, message: "Failed to load game definition" };
    }
  }

  const requests: Record<
    TableRequest,
    (connectionId: string, payload: unknown) => unknown
  > = {
    "game:get-log": gameLog,
    "games:list": () => ({ games: listGames() }) satisfies GamesListAck,
    "game:definition": (_connectionId, payload) => gameDefinition(payload),
  };

  return {
    async command(connectionId, name, args) {
      const handler = Object.prototype.hasOwnProperty.call(commands, name)
        ? commands[name as TableCommand]
        : undefined;
      if (!handler) {
        console.warn("[table] Ignoring unknown command", name);
        return;
      }
      try {
        await handler(connectionId, args);
      } catch (error) {
        // One bad message never takes the host down.
        console.error("[table] %s failed", name, error);
      }
    },

    request(connectionId, name, payload) {
      return Object.prototype.hasOwnProperty.call(requests, name)
        ? requests[name as TableRequest](connectionId, payload)
        : undefined;
    },

    connectionLost(connectionId) {
      seating.connectionLost(connectionId).seatsChanged.forEach(seatsChanged);
    },

    signedOut(connectionId) {
      for (const gameId of seating.signOut(connectionId).seatsChanged) {
        transport.leaveRoom(connectionId, gameId);
        seatsChanged(gameId);
      }
    },

    identityChanged(connectionId) {
      const updated = updateIdentity(connectionId, identityOf(connectionId));
      if (updated) {
        transport.sendToGame(
          updated.gameId,
          "game:seats",
          seatStatus(updated.gameId)
        );
      }
    },
  };
}
