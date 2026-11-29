import type { GameState } from "../../shared/schemas.js";
import { loadGameMeta } from "./game-meta.js";
import { getEvents, getViewSalt } from "./state.js";
import type { ProjectionInputs } from "./view-projection.js";

/** The game's log, view salt and metadata that every view of it is built from. */
export function projectionInputs(state: GameState): ProjectionInputs {
  return {
    events: getEvents(state.gameId),
    viewSalt: getViewSalt(state.gameId),
    showActionsToAll: loadGameMeta(state.rulesId).showActionsToAll === true,
    warn: (message, details) => console.warn(message, details),
  };
}
