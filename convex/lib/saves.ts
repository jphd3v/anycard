import type { Doc } from "../_generated/dataModel";
import {
  SAVED_GAME_FORMAT,
  type ClientIntent,
  type GameState,
  type SavedGame,
  type SavedMove,
} from "../../shared/schemas.js";
import { isOver } from "../../shared/outcome.js";

export const intentOf = (move: Doc<"moves">) =>
  JSON.parse(move.intentJson) as ClientIntent;

function toSavedMove(intent: ClientIntent): SavedMove {
  if (intent.type === "action") {
    return { type: "action", playerId: intent.playerId, action: intent.action };
  }
  return {
    type: "move",
    playerId: intent.playerId,
    fromPileId: intent.fromPileId,
    toPileId: intent.toPileId,
    ...(intent.cardId !== undefined ? { cardId: intent.cardId } : {}),
    ...(intent.cardIds !== undefined ? { cardIds: intent.cardIds } : {}),
    ...(intent.targetIndex !== undefined
      ? { targetIndex: intent.targetIndex }
      : {}),
  };
}

/** The game as a save (format 1): the seeded start, the bots and the moves. */
export function saveOf(
  game: Doc<"games">,
  state: GameState,
  moves: Doc<"moves">[]
): SavedGame {
  return {
    format: SAVED_GAME_FORMAT,
    gameId: game._id,
    rulesId: game.rulesId,
    seed: game.seed,
    bots: state.players.filter((p) => p.bot).map((p) => p.id),
    moves: moves.map((move) => toSavedMove(intentOf(move))),
    savedAt: new Date().toISOString(),
    finished: isOver(state),
  };
}
