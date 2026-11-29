import type { GameErrorCode } from "../../../shared/schemas.js";
import { projectState } from "../state.js";
import type { IntentAuthorizer } from "./intent-pipeline.js";
import { type Connection, getConnection } from "./presence.js";
import { authorizeSeatIntent } from "./table-rules.js";
import { phrase, type Text } from "../../../shared/phrase.js";

/**
 * Table actions decide who may act in a game beyond taking and leaving seats:
 * submit an intent as a seat and restart the game. Each
 * answer is an outcome the transport turns into messages. There is no host:
 * anyone seated in a game may restart it.
 */

export type TableActionRefusal = {
  ok: false;
  message: Text;
  code?: GameErrorCode;
};

function refuse(message: Text, code?: GameErrorCode): TableActionRefusal {
  return { ok: false, message, ...(code ? { code } : {}) };
}

function joinedConnection(
  connectionId: string,
  gameId: string
): Connection | TableActionRefusal {
  const connection = getConnection(connectionId);
  if (!connection || connection.gameId !== gameId) {
    return refuse(phrase("You aren't at this table."), "not-joined");
  }
  return connection;
}

/**
 * Who may submit an intent as which seat, decided against the pre-move state
 * inside the game's queue: a seated connection, under the rules every table
 * host shares (`authorizeSeatIntent`).
 */
export function intentAuthorizer(connectionId: string): IntentAuthorizer {
  return (state, intent) => {
    const connection = getConnection(connectionId);
    if (!connection) {
      return refuse(phrase("You aren't at this table."), "not-joined");
    }
    if (connection.gameId !== intent.gameId) {
      return refuse(phrase("Intent game mismatch"));
    }
    return authorizeSeatIntent(state, connection.playerId, intent);
  };
}

/** Anyone seated in the game may restart it, with or without a new seed. */
export function authorizeRestart(
  connectionId: string,
  gameId: string
): { ok: true } | TableActionRefusal {
  const connection = joinedConnection(connectionId, gameId);
  if ("ok" in connection) return connection;

  if (!projectState(gameId))
    return refuse(
      phrase("This game can no longer be found."),
      "game-not-found"
    );
  return { ok: true };
}
