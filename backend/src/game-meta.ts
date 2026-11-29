import { readRulesFile } from "./game-data.js";

export type GameMeta = {
  rulesId: string;
  gameName: string;
  displayName?: string;
  description?: string;
  /** One short line for the game list. */
  tagline?: string;
  players?: number;
  category?: string;
  supportsActions?: boolean;
  /**
   * When true, action buttons are shown to all players (e.g. Bridge bidding table).
   * When false (default), actions are only visible to the current player.
   */
  showActionsToAll?: boolean;
  /**
   * Optional label to display instead of "Winner" in the end-of-game overlay.
   * Useful for loser-only games like Shithead.
   */
  winnerLabel?: string;
};

export function loadGameMeta(rulesId: string): GameMeta {
  try {
    const raw = readRulesFile(rulesId, "meta.json");
    if (raw === undefined) throw new Error("meta.json not found");
    const parsed = JSON.parse(raw) as GameMeta;
    if (parsed.rulesId && parsed.rulesId !== rulesId) {
      console.warn(
        `[meta] rulesId mismatch in ${rulesId}/meta.json: got ${parsed.rulesId}`
      );
    }
    return {
      rulesId,
      gameName:
        parsed.gameName ?? parsed.displayName ?? parsed.rulesId ?? rulesId,
      description: parsed.description,
      tagline: parsed.tagline,
      players: parsed.players,
      category: parsed.category,
      supportsActions: parsed.supportsActions,
      showActionsToAll: parsed.showActionsToAll,
      winnerLabel: parsed.winnerLabel,
    };
  } catch (err) {
    console.warn(`[meta] Falling back to defaults for ${rulesId}: ${err}`);
    return {
      rulesId,
      gameName: rulesId,
    };
  }
}
