import type {
  ActionGrid,
  ClientIntent,
  GameEvent,
  GameLogEntry,
  GameState,
  PersistedExecutedIntent,
  Scoreboard,
} from "../../../shared/schemas.js";
import type { ValidationResult } from "../../../shared/validation.js";
import type { ValidationState } from "../validation-state.js";
import type { AiSupport } from "./ai-support.js";
import type { Text } from "../../../shared/phrase.js";

// Re-export AiSupport for game plugins
export type { AiSupport };

export interface ValidationHints {
  /**
   * Pile IDs whose full card contents should always be visible to the rules,
   * regardless of pile.visibility.
   */
  sharedPileIds?: string[];

  /**
   * Optional callback to decide whether a pile should be treated as “always fully visible”
   * to the rules, even if not strictly public. This is called in addition to sharedPileIds.
   */
  isPileAlwaysVisibleToRules?: (pileId: string) => boolean;

  /**
   * Optional callback that returns a lookup of cardId -> playerId for the current GameState.
   * This is used to populate ValidationPileSummary.cards[].playedBy.
   */
  buildPlayedByLookup?: (state: GameState) => Map<number, string | null>;
}

/**
 * Canonical, deterministic rule engine for a game.
 *
 * - Implemented in TypeScript.
 * - Operates on ValidationState (pre-move snapshot + recent events).
 * - Must be pure and deterministic: same input => same ValidationResult.
 *
 * Temporal model:
 * - The player's move has NOT been applied yet.
 * - ValidationState reflects the current game plus a simplified event window.
 */
export interface GameRuleModule {
  /**
   * Validates a move and determines its consequences deterministically.
   *
   * Temporal model:
   * - The player's move has not yet been applied to the engine state.
   * - `ValidationState` is a pre-move snapshot.
   * - The rule module may either:
   *   - Accept the move and emit engineEvents, or
   *   - Reject it with `valid: false` and a reason.
   */
  validate(state: ValidationState, intent: ClientIntent): ValidationResult;

  /**
   * Returns the legal client intents for the given player in the current
   * state.
   *
   * AI players choose only from this list, and the integration runner plays
   * games through it.
   *
   * - It MUST only return intents that would be accepted by `validate(...)`.
   * - It SHOULD reflect phase-specific constraints (e.g. "must draw", "must discard").
   * - It SHOULD be deterministic for a given state and player.
   */
  listLegalIntentsForPlayer(
    state: ValidationState,
    playerId: string
  ): ClientIntent[];

  /**
   * Optional: return a list of legal intents intended for human UI exposure.
   *
   * Use this to simplify or filter UI intents without affecting AI candidates.
   * Falls back to listLegalIntentsForPlayer when not provided.
   */
  listLegalIntentsForView?(
    state: ValidationState,
    playerId: string
  ): ClientIntent[];

  /**
   * Optional: the action buttons and scoreboards the table shows once a move
   * has been applied, read from the state it leaves (the piles, `rulesState`
   * and `currentPlayer` after the module's own events). The intent step
   * appends the `set-actions` and `set-scoreboards` events for it after every
   * accepted move that changed something, so a module with this hook never
   * emits them itself and cannot forget them on one path
   * (`test/derive-display.test.ts` holds every such module to that).
   */
  deriveDisplay?(state: ValidationState): {
    actions: ActionGrid;
    scoreboards: Scoreboard[];
  };

  /**
   * Optional: derive scoreboards specifically for the given viewer.
   *
   * Use this when some scoreboard cells depend on private information (e.g. a player's hand).
   * The returned scoreboards MUST NOT leak hidden information to other players/spectators.
   *
   * viewerId will sometimes be:
   * - a real seat/player id (normal player view)
   * - "__spectator__" (spectator view)
   */
  deriveScoreboardsForView?(
    gameState: GameState,
    viewerId: string
  ): Scoreboard[];

  /**
   * Optional: a short note per seat, shown on its pod after the card count,
   * such as "2 tricks" or "34 points". Keys are seat ids; a seat left out shows
   * only its card count. The same hidden-information rules as
   * deriveScoreboardsForView apply.
   */
  deriveSeatStatusForView?(
    gameState: GameState,
    viewerId: string
  ): Record<string, Text>;

  /**
   * Optional: one word naming a seat's part in the current deal, shown after
   * its name wherever the name is, such as "dummy". Keys are seat ids; a seat
   * left out shows its name alone. Keep it to a short word: it shares the
   * name's line on every screen. Hidden-information rules as above.
   */
  deriveSeatRoleForView?(
    gameState: GameState,
    viewerId: string
  ): Record<string, Text>;

  /**
   * Optional: the seats clockwise round the table now, for a game whose
   * players change places during a match (between sets of deals, say). The
   * table places each seat by this order instead of the layout file's; seat
   * ids, hands and scores stay with the player. Public: it must not depend on
   * hidden information. Null keeps the layout's places.
   */
  deriveSeatOrderForView?(gameState: GameState): string[] | null;

  /** The public seat whose cards are played, when another player controls them. */
  deriveTurnSeatForView?(gameState: GameState): string | null;

  /**
   * Optional: during an auction, each seat's calls so far, in order, as
   * short labels ("1♠", "2NT", "Pass"). The table lays them by the seat,
   * as bidding cards stay in front of a player, so what was said is not
   * forgotten. Return nothing outside an auction.
   */
  deriveSeatCallsForView?(
    gameState: GameState,
    viewerId: string
  ): Record<string, Text[]>;

  /**
   * Optional: on the viewer's turn, what they are to do now, in a few words
   * after "Your turn: " ("remember your two face-up cards, then press
   * Ready"). It replaces the turn line the table words from the legal
   * moves, for a step those cannot explain. Null leaves that wording.
   */
  /**
   * Optional, for bots: how well `seat` stands in a game not yet won, from
   * 0 (losing) through 0.5 (level) to 1 (winning), read from the full
   * state. A bot's playouts of a long match stop before anyone wins; they
   * are judged by this rather than as a draw, so the bot can tell a good
   * move from a poor one. Count what the score will count: points taken,
   * cards melded, cards left in hand. `rules/util/standing.ts` helps.
   * A finished game must read its winner ahead and the rest behind: the
   * bot judges finished playouts by it too, since a winner may be a team
   * or the one loser.
   */
  evaluateForSeat?(state: GameState, seat: string): number;

  /**
   * Optional, for bots: the move `seat` makes in a bot's playout, one of
   * `intents`, instead of a random one; null leaves it random. Playouts of
   * random moves say little in a game where a card's worth depends on how
   * the others answer it (a trick game); a plausible move makes them
   * telling. `state` is a world the bot sampled, so reading every pile is
   * fine. Use `random` for any choice the game leaves open, so the same
   * search always plays the same way.
   */
  playoutIntent?(
    state: GameState,
    seat: string,
    intents: ClientIntent[],
    random: () => number
  ): ClientIntent | null;

  /**
   * Optional, for bots: the move a bot in `seat` makes, one of `intents`,
   * in a phase playouts can't judge, such as an auction whose worth shows
   * only once the deal is played; null leaves the choice to the
   * simulation. `world` holds only what the seat may know: every pile it
   * can't see is dealt again at random.
   */
  botIntent?(
    world: GameState,
    seat: string,
    intents: ClientIntent[]
  ): ClientIntent | null;

  deriveTurnPromptForView?(gameState: GameState, viewerId: string): Text | null;

  /**
   * Optional: customize deterministic game-log entries derived from event history.
   *
   * Return custom entries to override the generic formatter. Return null/undefined
   * to fall back to the generic formatter output.
   */
  formatGameLog?(
    initialState: GameState,
    events: GameEvent[],
    genericEntries: GameLogEntry[],
    options?: {
      importedEventCount?: number;
      importedExecutedIntentCount?: number;
      executedIntents?: PersistedExecutedIntent[];
      viewerId?: string;
    }
  ): GameLogEntry[] | null | undefined;
}

export interface GamePlugin {
  /** Stable identifier for the game, e.g. "durak", "bridge". */
  id: string;
  /** Code-based rule engine for this game. */
  ruleModule: GameRuleModule;

  /**
   * Optional hints that customize how ValidationState is built for this game.
   */
  validationHints?: ValidationHints;

  /**
   * Optional AI support plugin for advanced AI features.
   *
   * When provided, enables:
   * - Custom candidate generation (including multi-move macros)
   * - Game-specific context building (recap + facts)
   * - Macro candidate execution
   *
   * If not provided, the engine falls back to default candidate generation
   * from listLegalIntentsForPlayer.
   */
  aiSupport?: AiSupport;
}
