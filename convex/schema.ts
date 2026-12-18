import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";

/**
 * Engine values (states, events, intents) are stored as JSON strings: they
 * stay out of validators and Convex's value limits, and the engine's types
 * may change without a schema change.
 */
export const seatValidator = v.object({
  seatId: v.string(),
  /** The member who holds the seat for the life of the game. */
  memberId: v.optional(v.id("members")),
  /** The holder's family name, as everyone at the table sees it. */
  name: v.optional(v.string()),
});

export default defineSchema({
  ...authTables,

  /** Accounts that joined the family with its code. */
  members: defineTable({
    userId: v.id("users"),
    name: v.string(),
    joinedAt: v.number(),
    /** When the member last closed the app; unset while it is open. */
    lastSeenAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_name", ["name"]),

  /**
   * One game's hot document: everything a move reads and writes. Moves on one
   * game conflict on it, so Convex serializes them.
   */
  games: defineTable({
    rulesId: v.string(),
    seed: v.string(),
    viewSalt: v.string(),
    phase: v.union(
      v.literal("open"),
      v.literal("playing"),
      v.literal("finished")
    ),
    /** The engine event count: the state version clients see. */
    version: v.number(),
    /** Bumped by every write; scheduled work runs only for its revision. */
    revision: v.number(),
    moveCount: v.number(),
    /** The current state, seat bot flags included. */
    stateJson: v.string(),
    /** The tail of the event log that rules and bots read (`LogWindow`). */
    tailJson: v.string(),
    /** `TurnCount`: whose turn it is and how often the turn has passed. */
    turnJson: v.string(),
    /** The last few change batches, for animations. */
    recentJson: v.string(),
    /** How often the game started again from its deal (reset, take-back). */
    restarts: v.optional(v.number()),
    /** The latest table message for everyone, such as a bot standing in. */
    notice: v.optional(v.object({ revision: v.number(), json: v.string() })),
    /** The version a turn deadlock was recorded for. */
    deadlockVersion: v.optional(v.number()),
    seats: v.array(seatValidator),
    /** The `tables` summary last written, to skip unchanged ones. */
    summaryJson: v.optional(v.string()),
    createdBy: v.id("members"),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
  }),

  /**
   * A small summary of each game for Home's lists, written only when it
   * changes, so lists never read the games' hot documents.
   */
  tables: defineTable({
    gameId: v.id("games"),
    rulesId: v.string(),
    gameName: v.string(),
    phase: v.union(
      v.literal("open"),
      v.literal("playing"),
      v.literal("finished")
    ),
    currentPlayer: v.union(v.string(), v.null()),
    seats: v.array(
      v.object({
        seatId: v.string(),
        name: v.string(),
        /** The holder's family name; unset for a free seat or a bot. */
        holder: v.optional(v.string()),
        isBot: v.boolean(),
      })
    ),
    /** People sit there and a seat is free: the family may join. */
    open: v.boolean(),
    updatedAt: v.number(),
  })
    .index("by_game", ["gameId"])
    .index("by_open", ["open", "updatedAt"])
    .index("by_phase", ["phase", "updatedAt"]),

  /**
   * A game the current rules would not replay in full, as it was saved before
   * its moves were cut back to what they accept. The owner may restore it.
   */
  keptGames: defineTable({
    gameId: v.id("games"),
    keptAt: v.number(),
    saveJson: v.string(),
  }).index("by_game", ["gameId"]),

  /** Who sits in which game, for "my games". */
  seatings: defineTable({
    gameId: v.id("games"),
    memberId: v.id("members"),
    seatId: v.string(),
  })
    .index("by_member", ["memberId"])
    .index("by_game", ["gameId"]),

  /** Every executed intent, in engine card ids: the game's history. */
  moves: defineTable({
    gameId: v.id("games"),
    seq: v.number(),
    intentJson: v.string(),
    turnNumber: v.number(),
    at: v.number(),
  }).index("by_game_seq", ["gameId", "seq"]),

  /**
   * One open app: heartbeats move its deadline, and the game it shows. Views
   * never read it, so heartbeats re-run no query.
   */
  sessions: defineTable({
    sessionId: v.string(),
    memberId: v.id("members"),
    gameId: v.optional(v.id("games")),
    deadline: v.number(),
  })
    .index("by_session", ["sessionId"])
    .index("by_member", ["memberId"]),

  /**
   * Who is here: a member in the family (`room` "family") or at a game
   * (`room` the game id). Written only when someone comes or goes.
   */
  here: defineTable({
    room: v.string(),
    memberId: v.id("members"),
  })
    .index("by_room", ["room", "memberId"])
    .index("by_member", ["memberId"]),

  /**
   * Sign-in codes for addresses on the reserved test domain. They are not
   * emailed; only internal functions read them (check:online, tests).
   */
  testInbox: defineTable({
    email: v.string(),
    code: v.string(),
    sentAt: v.number(),
  }).index("by_email", ["email", "sentAt"]),

  /** Wrong family codes, per account and for everyone. */
  familyAttempts: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
    stoppedUntil: v.optional(v.number()),
    nextStopMs: v.optional(v.number()),
    lastWrongAt: v.optional(v.number()),
  }).index("by_key", ["key"]),
});
