import { z } from "zod";
import type { Phrase, PhraseParam } from "./phrase.js";

const PhraseParamSchema: z.ZodType<PhraseParam> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    PhraseSchema,
    z.object({ seat: z.string() }),
  ])
);

export const PhraseSchema: z.ZodType<Phrase> = z.object({
  key: z.string().min(1),
  params: z.record(z.string(), PhraseParamSchema).optional(),
});

/** Text for players: a string shown as it is, or a phrase to translate. */
export const TextSchema = z.union([z.string(), PhraseSchema]);
const NonEmptyTextSchema = z.union([z.string().min(1), PhraseSchema]);

export const CardIdSchema = z.number().int().nonnegative();
const CardIdKeySchema = z.coerce.number().int().nonnegative();

export const CardViewIdSchema = z.number().int().nonnegative();

export const CardSchema = z.object({
  id: CardIdSchema,
  rank: z.string(),
  suit: z.string(),
  label: z.string().optional(),
});

export type CardId = z.infer<typeof CardIdSchema>;
export type CardViewId = z.infer<typeof CardViewIdSchema>;
export type Card = z.infer<typeof CardSchema>;

export const CardVisualSchema = z.object({
  rotationDeg: z.number().optional(),
});

export type CardVisual = z.infer<typeof CardVisualSchema>;

export const PileVisibilitySchema = z.enum(["public", "owner", "hidden"]);

export type PileVisibility = z.infer<typeof PileVisibilitySchema>;

/**
 * What a pile is at a real table, so a client can arrange any game on a small
 * screen without knowing it: a player's `hand`; the `stock` drawn from; the
 * `discard` pile; cards in `play` in the middle (the cards just played, the
 * cards on the table, a card turned up for the round); cards a seat or team
 * has `laid` down face up; a seat's own `tableau` of face-up or face-down
 * cards in front of them; cards a seat or team has `won`; and cards put
 * `aside` (a burned pile, a crib).
 */
export const PileRoleSchema = z.enum([
  "hand",
  "stock",
  "discard",
  "play",
  "laid",
  "tableau",
  "won",
  "aside",
]);

export type PileRole = z.infer<typeof PileRoleSchema>;

export const PileLayoutSchema = z.enum([
  "complete",
  "horizontal",
  "vertical",
  "spread",
]);

export type PileLayout = z.infer<typeof PileLayoutSchema>;

export const PileSchema = z.object({
  id: z.string(),
  ownerId: z.string().nullable(),
  visibility: PileVisibilitySchema,
  /** Inferred from owner and visibility when left out; see `pileRole`. */
  role: PileRoleSchema.optional(),
  /** The seats sharing a pile no one seat owns, such as a team's laid-down cards. */
  team: z.array(z.string()).optional(),
  cardIds: z.array(CardIdSchema),
  shuffle: z.boolean().optional(),
  shuffleGroup: z.string().optional(),
  allowReorder: z.boolean().optional(),
});

export type Pile = z.infer<typeof PileSchema>;

export const PlayerSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  aiProfileId: z.string().optional(),
  /** A bot plays this seat, on the server or on the device. */
  bot: z.boolean().default(false),
});

export type Player = z.infer<typeof PlayerSchema>;

// --- Grid System DSL ---

// Base interfaces for grid cells
export const BaseGridCellSchema = z.object({
  row: z.number().int().nonnegative(),
  col: z.number().int().nonnegative(),
  rowspan: z.number().int().positive().optional(),
  colspan: z.number().int().positive().optional(),
});

export type BaseGridCell = z.infer<typeof BaseGridCellSchema>;

// Action cell for input buttons
export const ActionCellSchema = BaseGridCellSchema.extend({
  /**
   * The ID sent to backend when clicked (e.g., "bid-1c", "fold").
   * MUST be unique in the grid.
   * RECOMMENDED: Use ASCII-only strings (no emojis/spaces) for reliable AI handling.
   */
  id: z.string(),
  label: TextSchema, // Text displayed on the button
  enabled: z.boolean(), // Clickable state
  /**
   * A label over a column of the grid, not a button: drawn as text and never
   * sent, so the buttons under it need not repeat it ("Grand" over "1", "2").
   */
  heading: z.boolean().optional(),
  /**
   * Taken by another player, no bubble says so at their seat: a step that
   * tells the others nothing, as Golf's Ready after looking at one's cards.
   */
  quiet: z.boolean().optional(),
  /**
   * A button of the bar under the table, kept out of the actions panel: the
   * Ready under a bidding table that stays open.
   */
  bar: z.boolean().optional(),
});

export type ActionCell = z.infer<typeof ActionCellSchema>;

// Action grid
export const ActionGridSchema = z.object({
  rows: z.number().int().nonnegative(),
  cols: z.number().int().nonnegative(),
  cells: z.array(ActionCellSchema),
  /**
   * A bidding table: shown whole for as long as the choice is open, with the
   * unavailable buttons dimmed instead of dropped.
   */
  keypad: z.boolean().optional(),
});

export type ActionGrid = z.infer<typeof ActionGridSchema>;

// Scoreboard cell for display
export const ScoreboardCellSchema = BaseGridCellSchema.extend({
  text: TextSchema, // unicode text, may contain suit symbols etc.
  role: z.enum(["header", "body", "total", "separator"]).optional(),
  align: z.enum(["left", "center", "right"]).optional(),
});

export const ScoreboardSchema = z.object({
  id: z.string(),
  title: TextSchema.optional(),
  rows: z.number().int().nonnegative(),
  cols: z.number().int().nonnegative(),
  cells: z.array(ScoreboardCellSchema),
});

export type ScoreboardCell = z.infer<typeof ScoreboardCellSchema>;
export type Scoreboard = z.infer<typeof ScoreboardSchema>;

export const PilePropertyOverridesSchema = z.object({
  layout: PileLayoutSchema.optional(),
  label: TextSchema.optional(),
  /** Shown under the pile's cards, such as who played them. */
  caption: TextSchema.optional(),
  isHand: z.boolean().optional(),
  allowReorder: z.boolean().optional(),
  /** Left empty for the rest of the deal: the table keeps no place for it. */
  unused: z.boolean().optional(),
});

export type PilePropertyOverrides = z.infer<typeof PilePropertyOverridesSchema>;

/**
 * How a finished game ended: seats or teams that won, the one or more that
 * lost (a game of avoiding last place), or no winner at all.
 */
export const GameOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("won"), winners: z.array(z.string()).min(1) }),
  z.object({ kind: z.literal("lost"), losers: z.array(z.string()).min(1) }),
  z.object({ kind: z.literal("tie") }),
]);

export type GameOutcome = z.infer<typeof GameOutcomeSchema>;

export const GameStateSchema = z.object({
  gameId: z.string(),
  rulesId: z.string(),
  gameName: z.string(),
  seed: z.string().optional(),
  cards: z.record(CardIdKeySchema, CardSchema),
  cardVisuals: z.record(CardIdKeySchema, CardVisualSchema).optional(),
  pileProperties: z.record(z.string(), PilePropertyOverridesSchema).optional(),
  piles: z.record(z.string(), PileSchema),
  players: z.array(PlayerSchema),
  /**
   * Seats that play as partners, each team of two or more. Needed where the
   * partners keep separate piles; teams that share a pile are also known
   * from that pile's `team`.
   */
  teams: z.array(z.array(z.string()).min(2)).optional(),
  currentPlayer: z.string().nullable(),
  /** What the table names as the result; see `shared/outcome.ts`. */
  winner: z.string().nullable(),
  /** How the game ended; null or absent while it runs. */
  outcome: GameOutcomeSchema.nullable().optional(),
  actions: ActionGridSchema,
  rulesState: z.unknown().optional(),
  scoreboards: z.array(ScoreboardSchema),
});

export type GameState = z.infer<typeof GameStateSchema>;

export const EventBaseSchema = z.object({
  id: z.number().int(),
  gameId: z.string(),
  playerId: z.string().nullable(),
  initiatedByPlayerId: z.string().nullable().optional(),
  initiatedByIntentType: z.enum(["move", "action"]).optional(),
  executorRole: z.enum(["player", "system"]).optional(),
});

export const MoveCardsEventSchema = EventBaseSchema.extend({
  type: z.literal("move-cards"),
  fromPileId: z.string(),
  toPileId: z.string(),
  cardIds: z.array(CardIdSchema).nonempty(),
  /** Optional target index for reordering within the same pile. */
  targetIndex: z.number().int().nonnegative().optional(),
});

export const SetCurrentPlayerEventSchema = EventBaseSchema.extend({
  type: z.literal("set-current-player"),
  player: z.string().nullable(),
});

export const SetWinnerEventSchema = EventBaseSchema.extend({
  type: z.literal("set-winner"),
  winner: z.string().nullable(),
  /** Absent in games recorded before outcomes: read through `outcomeOf`. */
  outcome: GameOutcomeSchema.optional(),
});

export const SetRulesStateEventSchema = EventBaseSchema.extend({
  type: z.literal("set-rules-state"),
  rulesState: z.unknown(),
});

export const SetScoreboardsEventSchema = EventBaseSchema.extend({
  type: z.literal("set-scoreboards"),
  scoreboards: z.array(ScoreboardSchema),
});

export const SetActionsEventSchema = EventBaseSchema.extend({
  type: z.literal("set-actions"),
  actions: ActionGridSchema,
});

export const SetPileVisibilityEventSchema = EventBaseSchema.extend({
  type: z.literal("set-pile-visibility"),
  pileId: z.string(),
  visibility: PileVisibilitySchema,
});

export const SetCardVisualsEventSchema = EventBaseSchema.extend({
  type: z.literal("set-card-visuals"),
  visuals: z.record(CardIdKeySchema, CardVisualSchema),
});

export const SetPilePropertiesEventSchema = EventBaseSchema.extend({
  type: z.literal("set-pile-properties"),
  properties: z.record(z.string(), PilePropertyOverridesSchema),
});

export const AnnounceAnchorSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pile"),
    pileId: z.string(),
  }),
  z.object({
    type: z.literal("screen"),
  }),
]);

export type AnnounceAnchor = z.infer<typeof AnnounceAnchorSchema>;

export const AnnounceKindSchema = z.enum(["announce", "action", "score"]);

export const AnnounceEventSchema = EventBaseSchema.extend({
  type: z.literal("announce"),
  text: NonEmptyTextSchema,
  anchor: AnnounceAnchorSchema.optional(),
  announceKind: AnnounceKindSchema.optional(),
});

/** Starts the message of a fatal error from the engine's turn-deadlock check. */
export const DEADLOCK_ASSERT_PREFIX = "[DEADLOCK_ASSERT]";

export const FatalErrorEventSchema = EventBaseSchema.extend({
  type: z.literal("fatal-error"),
  message: z.string(),
  source: z.enum(["ai", "rules", "engine"]).optional(),
});

export const GameEventSchema = z.discriminatedUnion("type", [
  MoveCardsEventSchema,
  SetCurrentPlayerEventSchema,
  SetWinnerEventSchema,
  SetRulesStateEventSchema,
  SetScoreboardsEventSchema,
  SetActionsEventSchema,
  SetPileVisibilityEventSchema,
  SetCardVisualsEventSchema,
  SetPilePropertiesEventSchema,
  AnnounceEventSchema,
  FatalErrorEventSchema,
]);

const EVENT_ENVELOPE_OMIT = {
  id: true,
  gameId: true,
  playerId: true,
  initiatedByPlayerId: true,
  initiatedByIntentType: true,
  executorRole: true,
} as const;

const MoveCardsEventPayloadSchema =
  MoveCardsEventSchema.omit(EVENT_ENVELOPE_OMIT);
const SetCurrentPlayerEventPayloadSchema =
  SetCurrentPlayerEventSchema.omit(EVENT_ENVELOPE_OMIT);
const SetWinnerEventPayloadSchema =
  SetWinnerEventSchema.omit(EVENT_ENVELOPE_OMIT);
const SetRulesStateEventPayloadSchema =
  SetRulesStateEventSchema.omit(EVENT_ENVELOPE_OMIT);
const SetScoreboardsEventPayloadSchema =
  SetScoreboardsEventSchema.omit(EVENT_ENVELOPE_OMIT);
const SetActionsEventPayloadSchema =
  SetActionsEventSchema.omit(EVENT_ENVELOPE_OMIT);

const SetPileVisibilityEventPayloadSchema = SetPileVisibilityEventSchema.omit({
  ...EVENT_ENVELOPE_OMIT,
});

const SetCardVisualsEventPayloadSchema = SetCardVisualsEventSchema.omit({
  ...EVENT_ENVELOPE_OMIT,
});

const SetPilePropertiesEventPayloadSchema = SetPilePropertiesEventSchema.omit({
  ...EVENT_ENVELOPE_OMIT,
});

const AnnounceEventPayloadSchema = AnnounceEventSchema.omit({
  ...EVENT_ENVELOPE_OMIT,
});

const FatalErrorEventPayloadSchema = FatalErrorEventSchema.omit({
  ...EVENT_ENVELOPE_OMIT,
});

export const GameEventPayloadSchema = z.discriminatedUnion("type", [
  MoveCardsEventPayloadSchema,
  SetCurrentPlayerEventPayloadSchema,
  SetWinnerEventPayloadSchema,
  SetRulesStateEventPayloadSchema,
  SetScoreboardsEventPayloadSchema,
  SetActionsEventPayloadSchema,
  SetPileVisibilityEventPayloadSchema,
  SetCardVisualsEventPayloadSchema,
  SetPilePropertiesEventPayloadSchema,
  AnnounceEventPayloadSchema,
  FatalErrorEventPayloadSchema,
]);

const PersistedMoveIntentBaseSchema = z.object({
  type: z.literal("move"),
  playerId: z.string(),
  fromPileId: z.string(),
  toPileId: z.string(),
  cardId: CardIdSchema.optional(),
  cardIds: z.array(CardIdSchema).optional(),
  targetIndex: z.number().int().nonnegative().optional(),
  turnNumber: z.number().int().nonnegative(),
  timestamp: z.string().datetime(),
});

function validatePersistedMoveIntentShape(
  data: z.infer<typeof PersistedMoveIntentBaseSchema>,
  ctx: z.RefinementCtx
): void {
  const hasCardId = data.cardId !== undefined;
  const hasCardIds = data.cardIds !== undefined;

  if (hasCardId === hasCardIds) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Exactly one of 'cardId' or 'cardIds' must be provided",
    });
  }

  if (hasCardIds) {
    const cardIds = data.cardIds ?? [];
    if (cardIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "cardIds array cannot be empty",
      });
    }
    const unique = new Set(cardIds);
    if (unique.size !== cardIds.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "cardIds contains duplicate card IDs",
      });
    }
  }
}

export const PersistedActionIntentSchema = z.object({
  type: z.literal("action"),
  playerId: z.string(),
  action: z.string(),
  turnNumber: z.number().int().nonnegative(),
  timestamp: z.string().datetime(),
});

export const PersistedExecutedIntentSchema = z
  .discriminatedUnion("type", [
    PersistedMoveIntentBaseSchema,
    PersistedActionIntentSchema,
  ])
  .superRefine((data, ctx) => {
    if (data.type !== "move") return;
    validatePersistedMoveIntentShape(data, ctx);
  });

export const GameLogKindSchema = z.enum([
  "setup",
  "action",
  "move",
  "turn",
  "round",
  "announce",
  "score",
  "winner",
  "recap",
  "system",
  "error",
]);

export const GameLogEntrySchema = z.object({
  index: z.number().int().nonnegative(),
  turnNumber: z.number().int().nonnegative(),
  kind: GameLogKindSchema,
  message: NonEmptyTextSchema,
  timestamp: z.string().datetime().optional(),
  imported: z.boolean().optional(),
  actorId: z.string().nullable().optional(),
  eventType: z.string().optional(),
  /**
   * A move's piles and cards, for a log that names them the way the table
   * does. `cards` is left out when the viewer did not see them.
   */
  move: z
    .object({
      from: z.string(),
      to: z.string(),
      count: z.number().int().nonnegative(),
      cards: z.string().optional(),
    })
    .optional(),
  /** The action an "action" entry records, when it came from a player's intent. */
  actionId: z.string().optional(),
});

export const GameLogFetchAckSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    gameId: z.string(),
    generatedAt: z.string().datetime(),
    entries: z.array(GameLogEntrySchema),
  }),
  z.object({
    ok: z.literal(false),
    message: z.string().min(1),
  }),
]);

export type MoveCardsEvent = z.infer<typeof MoveCardsEventSchema>;
export type SetCurrentPlayerEvent = z.infer<typeof SetCurrentPlayerEventSchema>;
export type SetWinnerEvent = z.infer<typeof SetWinnerEventSchema>;
export type SetRulesStateEvent = z.infer<typeof SetRulesStateEventSchema>;
export type SetScoreboardsEvent = z.infer<typeof SetScoreboardsEventSchema>;
export type SetActionsEvent = z.infer<typeof SetActionsEventSchema>;
export type SetPileVisibilityEvent = z.infer<
  typeof SetPileVisibilityEventSchema
>;
export type SetCardVisualsEvent = z.infer<typeof SetCardVisualsEventSchema>;
export type SetPilePropertiesEvent = z.infer<
  typeof SetPilePropertiesEventSchema
>;
export type AnnounceEvent = z.infer<typeof AnnounceEventSchema>;
export type AnnounceKind = z.infer<typeof AnnounceKindSchema>;
export type FatalErrorEvent = z.infer<typeof FatalErrorEventSchema>;
export type GameEvent = z.infer<typeof GameEventSchema>;
export type GameEventPayload = z.infer<typeof GameEventPayloadSchema>;
export type AnnounceEventPayload = z.infer<typeof AnnounceEventPayloadSchema>;
export type PersistedExecutedIntent = z.infer<
  typeof PersistedExecutedIntentSchema
>;
export type GameLogKind = z.infer<typeof GameLogKindSchema>;
export type GameLogEntry = z.infer<typeof GameLogEntrySchema>;
export type GameLogFetchAck = z.infer<typeof GameLogFetchAckSchema>;
export type EventExecutorRole = NonNullable<
  z.infer<typeof EventBaseSchema.shape.executorRole>
>;

// Base move intent schema
const MoveIntentBaseSchema = z.object({
  type: z.literal("move"),
  gameId: z.string(),
  playerId: z.string(),
  fromPileId: z.string(),
  toPileId: z.string(),
  cardId: CardIdSchema.optional(),
  cardIds: z.array(CardIdSchema).optional(),
  /** Optional target index for reordering within the same pile. */
  targetIndex: z.number().int().nonnegative().optional(),
});

// Helper to enforce the mutual-exclusion and array rules for move intents
function validateMoveIntentShape(
  data: z.infer<typeof MoveIntentBaseSchema>,
  ctx: z.RefinementCtx
): void {
  const hasCardId = data.cardId !== undefined;
  const hasCardIds = data.cardIds !== undefined;

  if (hasCardId === hasCardIds) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Exactly one of 'cardId' or 'cardIds' must be provided",
    });
  }

  if (hasCardIds) {
    const cardIds = data.cardIds ?? [];
    if (cardIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "cardIds array cannot be empty",
      });
    }
    const unique = new Set(cardIds);
    if (unique.size !== cardIds.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "cardIds contains duplicate card IDs",
      });
    }
  }
}

// Move intent schema with validation refinements
export const MoveIntentSchema = MoveIntentBaseSchema.superRefine(
  validateMoveIntentShape
);

export const ActionIntentSchema = z.object({
  type: z.literal("action"),
  gameId: z.string(),
  playerId: z.string(),
  action: z.string(), // The action ID (e.g. "1♠", "Pass", "Double")
});

export const ClientIntentSchema = z
  .discriminatedUnion("type", [MoveIntentBaseSchema, ActionIntentSchema])
  .superRefine((data, ctx) => {
    if (data.type !== "move") return;
    validateMoveIntentShape(data, ctx);
  });

export type ClientIntent = z.infer<typeof ClientIntentSchema>;
export type MoveIntent = z.infer<typeof MoveIntentSchema>;

export const LastActionSchema = z.object({
  id: z.string(),
  playerId: z.string(),
  action: z.string(),
  label: TextSchema.optional(),
  /** The action's button is `quiet`: the others see no bubble for it. */
  quiet: z.boolean().optional(),
  cardId: CardIdSchema.optional(),
  fromPileId: z.string().optional(),
  toPileId: z.string().optional(),
});

export type LastAction = z.infer<typeof LastActionSchema>;

export const CardViewSchema = z.object({
  id: CardViewIdSchema,
  label: z.string().optional(),
  rank: z.string().optional(),
  suit: z.string().optional(),
  faceDown: z.boolean(),
  rotationDeg: z.number().optional(),
});

export type CardView = z.infer<typeof CardViewSchema>;

export const ViewMoveCardsEventPayloadSchema =
  MoveCardsEventPayloadSchema.extend({
    cardIds: z.array(CardViewIdSchema).nonempty(),
    cardViews: z.array(CardViewSchema).optional(),
  });

export const ViewSetCardVisualsEventPayloadSchema =
  SetCardVisualsEventPayloadSchema.extend({
    visuals: z.record(CardIdKeySchema, CardVisualSchema),
  });

export const ViewEventPayloadSchema = z.discriminatedUnion("type", [
  ViewMoveCardsEventPayloadSchema,
  SetCurrentPlayerEventPayloadSchema,
  SetWinnerEventPayloadSchema,
  SetRulesStateEventPayloadSchema,
  SetScoreboardsEventPayloadSchema,
  SetActionsEventPayloadSchema,
  SetPileVisibilityEventPayloadSchema,
  ViewSetCardVisualsEventPayloadSchema,
  AnnounceEventPayloadSchema,
  FatalErrorEventPayloadSchema,
]);

export type ViewEventPayload = z.infer<typeof ViewEventPayloadSchema>;

export const PileViewSchema = z.object({
  id: z.string(),
  /** The name the rules gave the pile during play, if any. */
  label: TextSchema.optional(),
  ownerId: z.string().nullable().optional(),
  role: PileRoleSchema.optional(),
  team: z.array(z.string()).optional(),
  cards: z.array(CardViewSchema),
  totalCards: z.number().int().nonnegative().optional(),
  layout: PileLayoutSchema.optional(),
  allowReorder: z.boolean().optional(),
  /** The rules' note under the pile's cards, such as who played them. */
  caption: TextSchema.optional(),
  /** The rules leave the pile empty for the rest of the deal. */
  unused: z.boolean().optional(),
});

export type PileView = z.infer<typeof PileViewSchema>;

/**
 * Whether a seat played by a person has them at the table: "here", "away"
 * (they hold the seat but are not connected) or "open" (nobody holds it yet).
 * Left out for bot seats and on a device, where nobody comes or goes.
 */
export const SeatPresenceSchema = z.enum(["here", "away", "open"]);
export type SeatPresence = z.infer<typeof SeatPresenceSchema>;

export const SeatViewSchema = z.object({
  seatId: z.string(),
  name: z.string().optional(),
  ownerLabel: z.string().optional(),
  presence: SeatPresenceSchema.optional(),
  bot: z.boolean(),
  /** The game's short note on the seat beside its card count, e.g. "2 tricks". */
  status: TextSchema.optional(),
  /** The seat's part in this deal, one word after its name, e.g. "dummy". */
  role: TextSchema.optional(),
  /** The seat's calls in the auction under way, in order ("1♠", "Pass"). */
  calls: z.array(TextSchema).optional(),
});

export type SeatView = z.infer<typeof SeatViewSchema>;

export const GameViewCoreSchema = z.object({
  gameId: z.string(),
  rulesId: z.string(),
  gameName: z.string(),
  stateVersion: z.number().int().nonnegative().optional(),
  piles: z.array(PileViewSchema),
  winner: z.string().nullable(),
  outcome: GameOutcomeSchema.nullable().optional(),
  currentPlayer: z.string().nullable(),
  /** The public seat whose cards are played, which can differ from their controller. */
  currentSeatId: z.string().nullable().optional(),
  legalIntents: z.array(ClientIntentSchema).optional(),
  actions: ActionGridSchema, // New unified grid system
  rulesState: z.unknown().optional(),
  scoreboards: z.array(ScoreboardSchema),
  metadata: z.record(z.string(), z.string()).optional(),
  lastViewEvents: z.array(ViewEventPayloadSchema).optional(),
  lastFatalErrors: z.array(FatalErrorEventPayloadSchema).optional(),
  lastAction: LastActionSchema.optional(),
  seats: z.array(SeatViewSchema).optional(),
  /**
   * The seats clockwise round the table, when the game moves its players
   * between places during a match; the table places seats by it instead of
   * by the layout file.
   */
  seatOrder: z.array(z.string()).optional(),
  /** On the viewer's turn, the game's words for what to do now. */
  prompt: TextSchema.optional(),
});

export const GameViewSchema = GameViewCoreSchema;

export type GameView = z.infer<typeof GameViewSchema>;

/**
 * Machine-readable reasons on `game:error` for the cases clients react to
 * (leaving the game, re-joining). The message stays human-readable.
 */
export const GameErrorCodeSchema = z.enum([
  "game-not-found",
  /** The connection is not in any game, e.g. after a server restart. */
  "not-joined",
  /** The connection cannot take or act for the seat it asked for. */
  "join-rejected",
  /** Online play needs a signed-in member of the family. */
  "family-required",
  /** The game's save is on the device but can't be opened. */
  "save-unreadable",
]);

export type GameErrorCode = z.infer<typeof GameErrorCodeSchema>;

export const GameErrorPayloadSchema = z.object({
  message: TextSchema,
  source: z.enum(["app", "engine", "ai"]).optional(),
  code: GameErrorCodeSchema.optional(),
});

export type GameErrorPayload = z.infer<typeof GameErrorPayloadSchema>;

export const SeatStatusSchema = z.object({
  playerId: z.string(),
  name: z.string().optional(),
  ownerLabel: z.string().optional(),
  occupied: z.boolean(),
  bot: z.boolean(),
});

export type SeatStatus = z.infer<typeof SeatStatusSchema>;

export const SeatStatusEventSchema = z.object({
  gameId: z.string(),
  seed: z.string().optional(),
  seats: z.array(SeatStatusSchema),
});

export type SeatStatusEvent = z.infer<typeof SeatStatusEventSchema>;

/** `game:status`: a toast for one game's viewers or for every connection. */
export const GameStatusPayloadSchema = z.object({
  message: TextSchema,
  tone: z.enum(["info", "success", "warning", "error"]),
  source: z.enum(["ai", "rules", "engine", "app"]),
});

export type GameStatusPayload = z.infer<typeof GameStatusPayloadSchema>;

/** `game:validation`: the outcome of validating this connection's intent. */
export const GameValidationPayloadSchema = z.object({
  valid: z.boolean(),
  reason: TextSchema.nullable().optional(),
  nextPlayer: z.string().nullable().optional(),
  source: GameStatusPayloadSchema.shape.source.optional(),
});

export type GameValidationPayload = z.infer<typeof GameValidationPayloadSchema>;

/** `game:start:success`: the game this connection created or loaded. */
export const GameStartSuccessPayloadSchema = z.object({
  gameId: z.string(),
  rulesId: z.string(),
  seed: z.string().optional(),
  /** The seat the creator was given, when the start seated them. */
  seatId: z.string().optional(),
});

export type GameStartSuccessPayload = z.infer<
  typeof GameStartSuccessPayloadSchema
>;

// Layout schemas
export const GridCellSchema = BaseGridCellSchema;

export type GridCell = z.infer<typeof GridCellSchema>;

export const FloatingWidgetPositionSchema = z.enum([
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "center",
]);

export type FloatingWidgetPosition = z.infer<
  typeof FloatingWidgetPositionSchema
>;

export const FloatingWidgetConfigSchema = z.object({
  widget: z.enum(["actions", "scoreboards"]),
  position: FloatingWidgetPositionSchema,
  defaultOpen: z.boolean().optional(),
});

export type FloatingWidgetConfig = z.infer<typeof FloatingWidgetConfigSchema>;

export const LayoutCardOrderItemSchema = z.object({
  rank: z.string(),
  suit: z.string(),
});

export type LayoutCardOrderItem = z.infer<typeof LayoutCardOrderItemSchema>;

const LayoutPileSortOptionBaseSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  includeFaceDown: z.boolean().optional(),
  applyToLayouts: z.array(PileLayoutSchema).optional(),
});

export type LayoutPileSortOptionBase = z.infer<
  typeof LayoutPileSortOptionBaseSchema
>;

export const LayoutPileSortOptionSchema = z.discriminatedUnion("type", [
  LayoutPileSortOptionBaseSchema.extend({
    type: z.literal("bySuitRank"),
    suitOrder: z.array(z.string()).optional(),
    rankOrder: z.array(z.string()).optional(),
  }),
  LayoutPileSortOptionBaseSchema.extend({
    type: z.literal("byRank"),
    rankOrder: z.array(z.string()).optional(),
    suitOrder: z.array(z.string()).optional(),
  }),
  LayoutPileSortOptionBaseSchema.extend({
    type: z.literal("bySuit"),
    suitOrder: z.array(z.string()).optional(),
    rankOrder: z.array(z.string()).optional(),
  }),
  LayoutPileSortOptionBaseSchema.extend({
    type: z.literal("explicit"),
    order: z.array(LayoutCardOrderItemSchema).nonempty(),
  }),
]);

export type LayoutPileSortOption = z.infer<typeof LayoutPileSortOptionSchema>;

export const LayoutPileSortConfigSchema = z.object({
  default: z.string().optional(),
  options: z.array(LayoutPileSortOptionSchema).nonempty(),
  allowViewerToggle: z.boolean().optional(),
});

export type LayoutPileSortConfig = z.infer<typeof LayoutPileSortConfigSchema>;

export const LayoutZoneSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  cell: GridCellSchema,
  piles: z.array(z.string()),
  handForPlayerId: z.string().optional(),
  widget: z.enum(["actions", "scoreboards", "none"]).optional(),
  actionOrientation: z.enum(["horizontal", "vertical"]).optional(),
  pileOrientation: z.enum(["horizontal", "vertical"]).optional(),
  showLabel: z.boolean().optional(),
  rotation: z
    .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
    .optional(),
  subgrid: z
    .object({
      rows: z.number().int().positive(),
      cols: z.number().int().positive(),
      gap: z.string().optional(),
    })
    .optional(),
  pileGrid: z.record(z.string(), GridCellSchema).optional(),
  floatingWidgets: z.array(FloatingWidgetConfigSchema).optional(),
});

export type LayoutZone = z.infer<typeof LayoutZoneSchema>;

export const LayoutPileStyleSchema = z.object({
  layout: z.string().optional(),
  isHand: z.boolean().optional(),
  className: z.string().optional(),
  label: z.string().optional(),
  hideTitle: z.boolean().optional(),
  showDetails: z.boolean().optional(),
  sort: LayoutPileSortConfigSchema.optional(),
  allowReorder: z.boolean().optional(),
  /**
   * The id of a pile this one is laid over, card on card, as Shithead's
   * face-up cards lie on the face-down ones: on a phone the two are drawn
   * as one stack of places, this pile's cards set lower over the other's.
   */
  over: z.string().optional(),
  /**
   * The pile keeps its place while empty, for one that fills and empties
   * every turn (Golf's drawn card), so the table does not shift and resize
   * as it comes and goes.
   */
  keepPlace: z.boolean().optional(),
});

export type LayoutPileStyle = z.infer<typeof LayoutPileStyleSchema>;

export const GameLayoutSchema = z.object({
  rulesId: z.string(),
  rows: z.number().int().nonnegative(),
  cols: z.number().int().nonnegative(),
  zones: z.array(LayoutZoneSchema),
  pileStyles: z.record(z.string(), LayoutPileStyleSchema).optional(),
  autoRotate: z.boolean().optional(),
  mobileCompactOpponentHands: z.boolean().optional(),
});

export type GameLayout = z.infer<typeof GameLayoutSchema>;

// Game data the client requests through the connection: `games:list` for the
// catalog and `game:definition` for one game's metadata, layouts and rules.

/**
 * A game's own text in other languages: for each language, a table from the
 * English text (a phrase key, or the game's name, tagline or a layout label)
 * to its translation. English needs no table.
 */
export const GameTranslationsSchema = z.record(
  z.string(),
  z.record(z.string(), z.string())
);

export type GameTranslations = z.infer<typeof GameTranslationsSchema>;

export const GameCatalogEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  tagline: z.string().optional(),
  players: z.number().int().positive().optional(),
  category: z.string().optional(),
  /** The name, tagline, description and category in other languages. */
  translations: GameTranslationsSchema.optional(),
});

export type GameCatalogEntry = z.infer<typeof GameCatalogEntrySchema>;

export const GamesListAckSchema = z.object({
  games: z.array(GameCatalogEntrySchema),
});

export type GamesListAck = z.infer<typeof GamesListAckSchema>;

/** Whether this connection may play online, sent when it connects. */
export const FamilyStatusSchema = z.object({
  /** Online play here needs the family code. */
  required: z.boolean(),
  member: z.boolean(),
});

export type FamilyStatus = z.infer<typeof FamilyStatusSchema>;

/** A family member as the family sees them. */
export const FamilyPersonSchema = z.object({
  id: z.string(),
  name: z.string(),
  online: z.boolean(),
  lastSeenAt: z.string().nullable(),
});

export type FamilyPerson = z.infer<typeof FamilyPersonSchema>;

/** Every member, sent to members whenever someone joins, comes or goes. */
export const FamilyPeopleSchema = z.object({
  people: z.array(FamilyPersonSchema),
});

export type FamilyPeople = z.infer<typeof FamilyPeopleSchema>;

/** A table with people and a free seat, as the family sees it on Home. */
export const OpenTableSchema = z.object({
  gameId: z.string(),
  rulesId: z.string(),
  gameName: z.string(),
  seats: z.array(
    z.object({
      seatId: z.string(),
      /** The game's name for the seat. */
      name: z.string(),
      /** Who sits there, by family name; null for a free seat or a bot. */
      holder: z.string().nullable(),
      isBot: z.boolean(),
    })
  ),
});

export type OpenTable = z.infer<typeof OpenTableSchema>;

/** Every open table, sent to the family whenever the list changes. */
export const FamilyTablesSchema = z.object({
  tables: z.array(OpenTableSchema),
});

export type FamilyTables = z.infer<typeof FamilyTablesSchema>;

/** When the game was last saved, and when it was restored from a save. */
export const GamePersistenceSummarySchema = z.object({
  persistedAt: z.string().optional(),
  hydratedAt: z.string().optional(),
});

export type GamePersistenceSummary = z.infer<
  typeof GamePersistenceSummarySchema
>;

/** A game in the server's memory, as `GET /active-games` lists it. */
export const ActiveGameSummarySchema = z.object({
  gameId: z.string(),
  rulesId: z.string(),
  numSeats: z.number(),
  numOccupiedSeats: z.number(),
  hasWinner: z.boolean(),
  status: z.enum(["waiting", "playing", "finished"]),
  /** The seat whose turn it is; null before the deal and after the end. */
  currentPlayer: z.string().nullable(),
  persistence: GamePersistenceSummarySchema.optional(),
});

export type ActiveGameSummary = z.infer<typeof ActiveGameSummarySchema>;

export const ActiveGamesResponseSchema = z.object({
  games: z.array(ActiveGameSummarySchema),
});

/** One game with its seats, as `GET /active-games/:gameId` sends it. */
export const GameSummarySchema = ActiveGameSummarySchema.extend({
  gameName: z.string(),
  players: z.array(
    z.object({
      id: z.string(),
      name: z.string().optional(),
      occupied: z.boolean(),
    })
  ),
  seed: z.string().optional(),
});

export type GameSummary = z.infer<typeof GameSummarySchema>;

export const GameSummaryResponseSchema = z.object({
  game: GameSummarySchema,
});

export const FamilyJoinRequestSchema = z.object({
  code: z.string().max(200),
  name: z.string().max(200),
});

/**
 * The table's messages by name: what a client sends without an answer, what
 * it asks with an ack, and what the table sends back. The Table host handles
 * each command and request, and every transport and client adapter is typed
 * against these lists, so a message one side misses fails the type check.
 */
export const TABLE_COMMANDS = [
  "game:start",
  "game:watch",
  "game:join",
  "game:leave",
  "game:fill-with-bots",
  "game:intent",
  "game:set-seat-ai",
  "game:reset",
  "game:reset-seed",
  "game:take-back",
] as const;
export type TableCommand = (typeof TABLE_COMMANDS)[number];

export const TABLE_REQUESTS = [
  "game:get-log",
  "games:list",
  "game:definition",
] as const;
export type TableRequest = (typeof TABLE_REQUESTS)[number];

export const TABLE_EVENTS = [
  "game:state",
  "game:seats",
  "game:start:success",
  "game:ended",
  "game:error",
  "game:status",
  "game:validation",
  "game:invalid",
] as const;
export type TableEvent = (typeof TABLE_EVENTS)[number];

// Payloads clients send over the socket. Free strings are capped, so one
// message can't make the server hold or log much.
const RequestIdSchema = z.string().min(1).max(64);
const SeedSchema = z.string().max(64);

export const GameRefRequestSchema = z.object({ gameId: RequestIdSchema });
export const GameJoinRequestSchema = z.object({
  gameId: RequestIdSchema,
  playerId: RequestIdSchema,
});
/** `game:start` takes its arguments positionally: rules id, seed, options. */
export const GameStartArgsSchema = z.tuple([
  RequestIdSchema,
  SeedSchema.nullish(),
  z
    .object({
      /** The creator sits here at once. */
      seatId: RequestIdSchema.optional(),
      /**
       * Every other seat goes to a bot: a game against bots. Without
       * `seatId` the creator takes the first seat.
       */
      bots: z.boolean().optional(),
    })
    .nullish(),
]);
export const SetSeatAiRequestSchema = z.object({
  gameId: RequestIdSchema,
  seatId: RequestIdSchema,
  bot: z.boolean(),
});
export const ResetSeedRequestSchema = z.object({
  gameId: RequestIdSchema,
  seed: SeedSchema,
});
export const GameDefinitionRequestSchema = z.object({
  rulesId: RequestIdSchema,
});
export const AuthRefreshRequestSchema = z
  .object({
    token: z.string().max(8192).optional(),
    guestId: z.string().max(64).optional(),
  })
  .nullable();

export const FamilyJoinAckSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    reason: z.enum([
      "not-signed-in",
      "wrong-code",
      "too-many-tries",
      "bad-name",
      "name-taken",
      "unavailable",
    ]),
  }),
]);

export type FamilyJoinAck = z.infer<typeof FamilyJoinAckSchema>;

export const GameMetaSchema = z.object({
  rulesId: z.string(),
  gameName: z.string(),
  description: z.string().optional(),
  players: z.number().int().positive().optional(),
  category: z.string().optional(),
  supportsActions: z.boolean().optional(),
  winnerLabel: z.string().optional(),
});

export type GameMeta = z.infer<typeof GameMetaSchema>;

export const GameDefinitionAckSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    rulesId: z.string(),
    meta: GameMetaSchema,
    layouts: z.object({
      landscape: GameLayoutSchema,
      portrait: GameLayoutSchema.optional(),
    }),
    /** Null when the game has no rules markdown. */
    rulesMarkdown: z.string().nullable(),
    /** The rules markdown in other languages, by language. */
    translatedRules: z.record(z.string(), z.string()).optional(),
    /** Every text of the game in other languages. */
    translations: GameTranslationsSchema.optional(),
    /**
     * The seats in playing order, from the game's initial state, each with
     * the piles it owns, its hand first, by which the layout places it.
     */
    seats: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        piles: z.array(z.string()).optional(),
      })
    ),
    /** Seats that play as partners, each team of two or more. */
    teams: z.array(z.array(z.string())),
  }),
  z.object({
    ok: z.literal(false),
    message: z.string().min(1),
  }),
]);

export type GameDefinitionAck = z.infer<typeof GameDefinitionAckSchema>;

// A game kept on the device. It holds only what replays the game on a later
// version: the seeded start, who the bots are and the moves in engine card ids.
// Engine events and views are rebuilt, so their shapes may change freely.

export const SAVED_GAME_FORMAT = 1;

export const SavedMoveSchema = z
  .discriminatedUnion("type", [
    MoveIntentBaseSchema.omit({ gameId: true }),
    ActionIntentSchema.omit({ gameId: true }),
  ])
  .superRefine((data, ctx) => {
    if (data.type !== "move") return;
    validateMoveIntentShape({ ...data, gameId: "" }, ctx);
  });

export type SavedMove = z.infer<typeof SavedMoveSchema>;

export const SavedGameSchema = z.object({
  format: z.literal(SAVED_GAME_FORMAT),
  gameId: z.string().min(1),
  rulesId: z.string().min(1),
  seed: z.string().min(1),
  /** Seats the bots play. */
  bots: z.array(z.string()),
  moves: z.array(SavedMoveSchema),
  savedAt: z.string().datetime(),
  finished: z.boolean(),
});

export type SavedGame = z.infer<typeof SavedGameSchema>;
