import type { GameState } from "../../../shared/schemas.js";
import { projectionInputs } from "../projection-inputs.js";
import {
  projectChange,
  type ViewContext,
  type ViewerPayload,
} from "../view-projection.js";
import {
  type Connection,
  seatOwnerLabel,
  seatPresence,
  viewerIdOf,
} from "./presence.js";
import { getPersistenceMetadata } from "./tables.js";
import type { RecentChange } from "./notifier.js";

/**
 * The server's side of the Viewer projection: it supplies the game's log,
 * salt and metadata, and who sits in each seat and whether they are here.
 */

export type { ViewerPayload };

export interface ProjectedUpdate {
  forViewer(connection: Connection): ViewerPayload;
}

/** Without `ownerLabels`, seats don't name who holds them. */
export function projectUpdate(
  state: GameState,
  recent: RecentChange = {},
  { ownerLabels = true }: { ownerLabels?: boolean } = {}
): ProjectedUpdate {
  const change = projectChange(state, projectionInputs(state), recent);
  return {
    forViewer(connection) {
      return change.forViewer({
        viewerId: viewerIdOf(connection),
        seatId: connection.playerId,
        context: viewContext(state, ownerLabels),
      });
    },
  };
}

function viewContext(state: GameState, ownerLabels: boolean): ViewContext {
  const { gameId, players } = state;
  const persistenceMetadata = getPersistenceMetadata(gameId);
  return {
    seatOwnerLabel: (seatId) =>
      ownerLabels ? seatOwnerLabel(gameId, seatId) : undefined,
    seatPresence: (seatId) => {
      const seat = players.find((player) => player.id === seatId);
      return seat ? seatPresence(gameId, seat) : undefined;
    },
    ...(persistenceMetadata ? { persistenceMetadata } : {}),
  };
}
