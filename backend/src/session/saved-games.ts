import {
  SAVED_GAME_FORMAT,
  type ClientIntent,
  type PersistedExecutedIntent,
  type SavedGame,
  type SavedMove,
} from "../../../shared/schemas.js";
import { loadAndValidateGameConfig } from "../game-config.js";
import { getGameHistory, initGame, setSeatBot } from "../state.js";
import { replayMoves } from "./intent-pipeline.js";

/**
 * Saved games keep the seeded start, the bots and the moves, and are restored
 * by replaying the moves through the rules (docs/adr/0006). Nothing the
 * engine derives is stored, so a later version rebuilds it its own way.
 */

function toSavedMove(intent: PersistedExecutedIntent): SavedMove {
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

/** The game as it would be saved now, or null when it is not in memory. */
export function savedGameOf(
  gameId: string,
  savedAt = new Date()
): SavedGame | null {
  const history = getGameHistory(gameId);
  const seed = history?.initialState.seed;
  if (!history || !seed) return null;
  const { initialState, events, executedIntents } = history;
  return {
    format: SAVED_GAME_FORMAT,
    gameId,
    rulesId: initialState.rulesId,
    seed,
    bots: initialState.players
      .filter((player) => player.bot)
      .map((player) => player.id),
    moves: executedIntents.map(toSavedMove),
    savedAt: savedAt.toISOString(),
    finished: events.some((event) => event.type === "set-winner"),
  };
}

/**
 * Recreates a saved game under its own id and replays its moves. A move the
 * current rules refuse ends the replay there; the result says how far it got.
 */
export function restoreSavedGame(
  save: SavedGame
): Promise<{ applied: number; refused?: string }> {
  const initial = loadAndValidateGameConfig(save.rulesId, save.seed);
  initGame({ ...initial, gameId: save.gameId });
  for (const seat of save.bots) setSeatBot(save.gameId, seat, true);
  const moves: ClientIntent[] = save.moves.map((move) => ({
    ...move,
    gameId: save.gameId,
  }));
  return replayMoves(save.gameId, moves);
}
