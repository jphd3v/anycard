import type { GameState, SavedGame } from "../shared/schemas.js";
import { restoreSavedGame } from "../backend/src/session/saved-games.js";
import { closeGame, projectState } from "../backend/src/state.js";

/**
 * Saved games recorded with bots playing, kept so that every later version
 * replays them the same way (docs/adr/0006). Each fixture holds the save and
 * what replaying it gave when it was recorded: how many moves applied and the
 * game's outcome in engine terms. Scoreboards are left out: they are display
 * text, rebuilt freely; the scores themselves live in `rulesState`.
 */
export type SaveFixture = {
  save: SavedGame;
  applied: number;
  final: FinalState;
};

export type FinalState = {
  piles: Record<string, GameState["piles"][string]["cardIds"]>;
  currentPlayer: string | null;
  winner: string | null;
  rulesState: unknown;
};

export const SAVE_FIXTURES_DIR = "test/fixtures/saves";

/** Restores the save the way devices and the server do, then forgets it. */
export async function replayFixture(
  save: SavedGame
): Promise<{ applied: number; refused?: string; final: FinalState }> {
  try {
    const { applied, refused } = await restoreSavedGame(save);
    const game = projectState(save.gameId);
    if (!game) throw new Error(`${save.gameId} is not in memory`);
    const final: FinalState = {
      piles: Object.fromEntries(
        Object.entries(game.piles).map(([id, pile]) => [id, pile.cardIds])
      ),
      currentPlayer: game.currentPlayer,
      winner: game.winner,
      rulesState: game.rulesState ?? null,
    };
    return {
      applied,
      ...(refused !== undefined ? { refused } : {}),
      // As the fixture file holds it: fields left undefined are dropped.
      final: JSON.parse(JSON.stringify(final)) as FinalState,
    };
  } finally {
    closeGame(save.gameId);
  }
}
