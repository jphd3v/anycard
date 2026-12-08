import { z } from "zod";
import {
  FamilyJoinAckSchema,
  FamilyPeopleSchema,
  FamilyTablesSchema,
  FamilyStatusSchema,
  GameDefinitionAckSchema,
  GameErrorPayloadSchema,
  GameLogFetchAckSchema,
  GamesListAckSchema,
  GameStartSuccessPayloadSchema,
  GameStatusPayloadSchema,
  GameValidationPayloadSchema,
  GameViewCoreSchema,
  SeatStatusEventSchema,
  type ClientIntent,
  type FamilyJoinAck,
  type GameDefinitionAck,
  type GameLogFetchAck,
  type GamesListAck,
  type GameView,
  type TableCommand,
  type TableEvent,
} from "../../../shared/schemas";

/**
 * The frontend's one connection to the game server. Adapters: socket.io in
 * the browser (`socketConnection.ts`), in memory for tests
 * (`memoryConnection.ts`). Both check incoming payloads with
 * `parseServerEvent` and `parseAck`, so code above the port only sees
 * payloads that match `shared/schemas.ts`.
 */
export interface ServerConnection {
  /** Opens the connection if it is not open. */
  connect(): void;
  send<K extends keyof ServerCommands>(
    name: K,
    ...args: ServerCommands[K]
  ): void;
  /** A command the server acknowledges; rejects on timeout or a malformed ack. */
  request<K extends keyof ServerRequests>(
    name: K,
    payload: ServerRequests[K]["payload"]
  ): Promise<ServerRequests[K]["ack"]>;
  /** Connection changes and server events that passed validation. */
  subscribe(listener: (event: ServerEvent) => void): () => void;
}

export type StartGameOptions = {
  /** The creator sits here at once. */
  seatId?: string;
  /** Bots take every other seat: a game against bots. */
  bots?: boolean;
  /**
   * Play this game on the device, against bots: the routed connection sends
   * it to the device's engine and never to the server.
   */
  onDevice?: boolean;
};

type CommandArgs = {
  "game:join": [
    {
      gameId: string;
      playerId: string;
    },
  ];
  "game:watch": [{ gameId: string }];
  "game:leave": [];
  "game:reset": [gameId: string];
  "game:reset-seed": [{ gameId: string; seed: string }];
  "game:intent": [ClientIntent];
  "game:start": [rulesId: string, seed?: string, options?: StartGameOptions];
  "game:set-seat-ai": [{ gameId: string; seatId: string; bot: boolean }];
  "game:fill-with-bots": [{ gameId: string }];
  "game:take-back": [{ gameId: string }];
};

/**
 * Fire-and-forget commands, as the argument list each socket event takes:
 * the table's own list of commands, so a command without its arguments here
 * fails the type check.
 */
export type ServerCommands = { [K in TableCommand]: CommandArgs[K] };

const ackSchemas = {
  "game:get-log": GameLogFetchAckSchema,
  "games:list": GamesListAckSchema,
  "game:definition": GameDefinitionAckSchema,
  "family:join": FamilyJoinAckSchema,
};

export type ServerRequests = {
  "game:get-log": { payload: { gameId: string }; ack: GameLogFetchAck };
  "games:list": { payload: Record<string, never>; ack: GamesListAck };
  "game:definition": { payload: { rulesId: string }; ack: GameDefinitionAck };
  "family:join": {
    payload: { code: string; name: string };
    ack: FamilyJoinAck;
  };
};

/** Completes "Timed out while …" and "Invalid response while …". */
export const REQUEST_DESCRIPTIONS: Record<keyof ServerRequests, string> = {
  "game:get-log": "fetching game log",
  "games:list": "fetching the game list",
  "game:definition": "fetching game data",
  "family:join": "joining the family",
};

export function parseAck<K extends keyof ServerRequests>(
  name: K,
  raw: unknown
): ServerRequests[K]["ack"] {
  const parsed = ackSchemas[name].safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid response while ${REQUEST_DESCRIPTIONS[name]}`);
  }
  return parsed.data as ServerRequests[K]["ack"];
}

/**
 * State payloads are checked only for the fields that identify them. The full
 * `GameViewSchema` would parse the whole table on every move, and the backend
 * does not check its views against it, so a strict parse could drop states
 * the client renders today. The payload is passed on unchanged.
 */
const GameViewEnvelopeSchema = GameViewCoreSchema.pick({
  gameId: true,
  rulesId: true,
  stateVersion: true,
})
  .extend({ piles: z.array(z.unknown()) })
  .passthrough();

const eventSchemas = {
  connect: z.unknown(),
  disconnect: z.unknown(),
  "game:state": GameViewEnvelopeSchema,
  "game:error": GameErrorPayloadSchema,
  "game:validation": GameValidationPayloadSchema,
  "game:invalid": z.unknown(),
  "game:seats": SeatStatusEventSchema,
  "game:status": GameStatusPayloadSchema,
  "game:start:success": GameStartSuccessPayloadSchema,
  "game:ended": z.unknown(),
  "family:status": FamilyStatusSchema,
  "family:people": FamilyPeopleSchema,
  "family:tables": FamilyTablesSchema,
} satisfies Record<TableEvent, z.ZodTypeAny> & Record<string, z.ZodTypeAny>;

type ServerEventName = keyof typeof eventSchemas;

type ServerEventPayloads = {
  [K in ServerEventName]: K extends "game:state"
    ? GameView
    : K extends "connect" | "disconnect" | "game:invalid" | "game:ended"
      ? undefined
      : z.infer<(typeof eventSchemas)[K]>;
};

export type ServerEvent = {
  [K in ServerEventName]: { name: K; payload: ServerEventPayloads[K] };
}[ServerEventName];

export const SERVER_EVENT_NAMES = Object.keys(
  eventSchemas
) as ServerEventName[];

/**
 * Checks one incoming socket event against its schema. Returns null for
 * unknown events and malformed payloads, except that a malformed `game:error`
 * still arrives as a generic error so the client reacts to the failure.
 */
export function parseServerEvent(
  name: string,
  raw: unknown
): ServerEvent | null {
  if (!Object.hasOwn(eventSchemas, name)) return null;
  const eventName = name as ServerEventName;
  const parsed = eventSchemas[eventName].safeParse(raw);
  if (!parsed.success) {
    if (eventName === "game:error") {
      return {
        name: "game:error",
        payload: { message: "Unexpected server error" },
      };
    }
    return null;
  }
  switch (eventName) {
    case "connect":
    case "disconnect":
    case "game:invalid":
    case "game:ended":
      return { name: eventName, payload: undefined };
    case "game:state":
      return { name: eventName, payload: raw as GameView };
    default:
      return { name: eventName, payload: parsed.data } as ServerEvent;
  }
}
