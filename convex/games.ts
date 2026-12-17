import "./lib/engine.js";
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import {
  ClientIntentSchema,
  type ClientIntent,
  type GameState,
  type LastAction,
  type SeatStatusEvent,
} from "../shared/schemas.js";
import type { EngineEvent } from "../shared/validation.js";
import { isOver } from "../shared/outcome.js";
import { describeLifecycle } from "../shared/lifecycle.js";
import { phrase, type Text } from "../shared/phrase.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { startingTurn } from "../backend/src/state.js";
import { loadGameMeta } from "../backend/src/game-meta.js";
import {
  projectChange,
  type ViewerPayload,
} from "../backend/src/view-projection.js";
import { SPECTATOR_VIEW_ID } from "../backend/src/view-ids.js";
import {
  authorizeSeatIntent,
  refuseBotChange,
  refuseSeatTaking,
  seatStatusOf,
} from "../backend/src/session/table-rules.js";
import { currentMember, requireMember } from "./lib/access";
import {
  applyEngineIntent,
  applyIntent,
  loadTable,
  readTable,
  saveTable,
  seatOf,
  setSeatBot,
  type Rejection,
  type Table,
} from "./lib/table";

/** What a command answers: done, or why not, in the shape clients report. */
export type CommandOutcome = { ok: true } | ({ ok: false } & Rejection);

const done = { ok: true } as const;

/** Rejections carry `Text` values; JSON drops what Convex values can't hold. */
function refused(rejection: Rejection): CommandOutcome {
  return JSON.parse(JSON.stringify({ ok: false, ...rejection }));
}

const notAtTable = (): CommandOutcome =>
  refused({
    kind: "error",
    message: phrase("You aren't at this table."),
    code: "not-joined",
  });

function seatIsOpen(table: Table, seat: GameState["players"][number]) {
  return !seat.bot && !table.seats.find((s) => s.seatId === seat.id)?.memberId;
}

/**
 * Deals a table with people once every seat is taken or a bot's: after the
 * last person sits down (`minPeople` 2, so a game against bots is dealt by
 * its player once their table shows), or when someone fills the empty seats
 * with bots. Only the first deal; later ones follow the game's Next round.
 */
async function dealWhenFull(table: Table, minPeople: number): Promise<void> {
  const { state } = table;
  if (isOver(state)) return;
  const { awaitingStart, isContinuation } = describeLifecycle(state);
  if (!awaitingStart || isContinuation) return;
  if (state.players.some((seat) => seatIsOpen(table, seat))) return;
  const people = state.players.filter((seat) =>
    table.seats.some((s) => s.seatId === seat.id && s.memberId)
  );
  if (people.length < Math.max(1, minPeople)) return;
  const intent: ClientIntent = {
    type: "action",
    gameId: state.gameId,
    playerId: people[0].id,
    action: "start-game",
  };
  await applyEngineIntent(table, intent, intent);
}

async function recordSeating(
  ctx: Parameters<typeof saveTable>[0],
  table: Table,
  member: Doc<"members">,
  seatId: string
): Promise<void> {
  const existing = await ctx.db
    .query("seatings")
    .withIndex("by_game", (q) => q.eq("gameId", table.game._id))
    .filter((q) => q.eq(q.field("memberId"), member._id))
    .unique();
  if (existing) await ctx.db.patch(existing._id, { seatId });
  else {
    await ctx.db.insert("seatings", {
      gameId: table.game._id,
      memberId: member._id,
      seatId,
    });
  }
}

/** Gives `seatId` to the member; one person holds one seat in a game. */
function holdSeat(table: Table, member: Doc<"members">, seatId: string) {
  table.seats = table.seats.map((seat) => {
    if (seat.seatId === seatId) {
      return { seatId, memberId: member._id, name: member.name };
    }
    return seat.memberId === member._id ? { seatId: seat.seatId } : seat;
  });
}

export const start = mutation({
  args: {
    rulesId: v.string(),
    seed: v.optional(v.string()),
    seatId: v.optional(v.string()),
    bots: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const member = await requireMember(ctx);
    let initial: GameState;
    try {
      initial = loadAndValidateGameConfig(
        args.rulesId,
        args.seed?.slice(0, 64)
      );
    } catch (error) {
      console.error("[games.start]", args.rulesId, error);
      throw new ConvexError({
        code: "start-failed",
        message: "The game could not be started.",
      });
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const gameId = await ctx.db.insert("games", {
      rulesId: initial.rulesId,
      seed: initial.seed ?? "",
      viewSalt: Array.from(salt, (b) => b.toString(16).padStart(2, "0")).join(
        ""
      ),
      phase: "open",
      version: 0,
      revision: 0,
      moveCount: 0,
      stateJson: "",
      tailJson: "[]",
      turnJson: JSON.stringify(startingTurn(initial)),
      recentJson: "[]",
      seats: initial.players.map((player) => ({ seatId: player.id })),
      createdBy: member._id,
      updatedAt: Date.now(),
    });
    const state: GameState = { ...initial, gameId };
    const game = (await ctx.db.get(gameId))!;
    const table = readTable({ ...game, stateJson: JSON.stringify(state) });

    // A game against bots seats its starter in the first seat by default.
    const seatId =
      args.seatId ?? (args.bots ? state.players[0]?.id : undefined);
    if (seatId) {
      const refusal = refuseSeatTaking(state, seatId);
      if (refusal)
        throw new ConvexError({
          code: "join-rejected",
          message: "Player seat not recognized",
        });
      holdSeat(table, member, seatId);
      await recordSeating(ctx, table, member, seatId);
      if (args.bots) {
        for (const seat of state.players) {
          if (seat.id !== seatId) setSeatBot(table, seat.id, true);
        }
      }
    }
    await saveTable(ctx, table);
    return {
      gameId: gameId as string,
      rulesId: state.rulesId,
      ...(state.seed ? { seed: state.seed } : {}),
      ...(seatId ? { seatId } : {}),
    };
  },
});

export const join = mutation({
  args: { gameId: v.string(), seatId: v.string() },
  handler: async (ctx, { gameId, seatId }): Promise<CommandOutcome> => {
    const member = await requireMember(ctx);
    const table = await loadTable(ctx, gameId);
    const held = seatOf(table, member._id);

    // A bot that stood in for the person while they were away steps aside.
    const seat = table.state.players.find((player) => player.id === seatId);
    if (held === seatId && seat?.bot && !isOver(table.state)) {
      setSeatBot(table, seatId, false);
    }
    const refusal = refuseSeatTaking(table.state, seatId);
    if (refusal) {
      return refused({
        kind: "error",
        message: refusal.message,
        ...(refusal.code ? { code: refusal.code } : {}),
      });
    }
    const holder = table.seats.find((s) => s.seatId === seatId)?.memberId;
    if (holder && holder !== member._id) {
      return refused({
        kind: "error",
        message: phrase("Someone else is sitting there."),
        code: "join-rejected",
      });
    }
    holdSeat(table, member, seatId);
    await recordSeating(ctx, table, member, seatId);
    // The last person to sit down at a table with people starts it.
    await dealWhenFull(table, 2);
    await saveTable(ctx, table);
    return done;
  },
});

export const fillWithBots = mutation({
  args: { gameId: v.string() },
  handler: async (ctx, { gameId }): Promise<CommandOutcome> => {
    const member = await requireMember(ctx);
    const table = await loadTable(ctx, gameId);
    if (!seatOf(table, member._id)) return notAtTable();
    if (isOver(table.state)) return done;
    for (const seat of table.state.players) {
      if (seatIsOpen(table, seat)) setSeatBot(table, seat.id, true);
    }
    await dealWhenFull(table, 1);
    await saveTable(ctx, table);
    return done;
  },
});

export const setSeatBotFlag = mutation({
  args: { gameId: v.string(), seatId: v.string(), bot: v.boolean() },
  handler: async (ctx, { gameId, seatId, bot }): Promise<CommandOutcome> => {
    const member = await requireMember(ctx);
    const table = await loadTable(ctx, gameId);
    // Only someone seated at the table hands seats to bots or back.
    if (!seatOf(table, member._id)) return notAtTable();
    const refusal = refuseBotChange(table.state, {
      seatId,
      bot,
      occupied: table.seats.some((s) => s.seatId === seatId && s.memberId),
    });
    if (refusal) return refused({ kind: "error", message: refusal });
    setSeatBot(table, seatId, bot);
    await saveTable(ctx, table);
    return done;
  },
});

export const submitIntent = mutation({
  args: { intent: v.any() },
  handler: async (ctx, args): Promise<CommandOutcome> => {
    const parsed = ClientIntentSchema.safeParse(args.intent);
    if (!parsed.success) {
      return refused({ kind: "error", message: "Invalid intent payload" });
    }
    const intent = parsed.data;
    const member = await requireMember(ctx);
    const table = await loadTable(ctx, intent.gameId);
    const seatId = seatOf(table, member._id);
    if (!seatId) return notAtTable();
    const decision = authorizeSeatIntent(table.state, seatId, intent);
    if (!decision.ok) {
      return refused({
        kind: "error",
        message: decision.message,
        ...(decision.code ? { code: decision.code } : {}),
      });
    }
    const rejection = await applyIntent(table, decision.intent);
    if (rejection) return refused(rejection);
    await saveTable(ctx, table);
    return done;
  },
});

/** One recent change as a viewer sees it. */
export type ViewChange = {
  /** The state version right after the change. */
  version: number;
  /** The version the change started from. */
  from: number;
  viewEvents: unknown[];
  fatalErrors: EngineEvent[];
};

/** Everything a client shows of one table, for the signed-in viewer. */
export type TableSnapshot = {
  /** The view without its last-change fields, which `changes` carries. */
  view: ViewerPayload;
  changes: ViewChange[];
  lastAction?: LastAction;
  seats: SeatStatusEvent;
  /** The viewer's own seat, if they hold one. */
  seatId: string | null;
};

export type ViewResult =
  | { ok: true; snapshotJson: string }
  | { ok: false; code: string; message: Text };

/**
 * The table as the signed-in viewer may see it: their seat's view, or the
 * public view for a member who holds no seat. Card ids are the viewer's own;
 * nothing hidden from them leaves the server.
 */
export const view = query({
  args: { gameId: v.string() },
  handler: async (ctx, { gameId }): Promise<ViewResult> => {
    const member = await currentMember(ctx);
    if (!member) {
      return {
        ok: false,
        code: "family-required",
        message: "Join the family to play online.",
      };
    }
    const id = ctx.db.normalizeId("games", gameId);
    const game = id ? await ctx.db.get(id) : null;
    if (!game) {
      return {
        ok: false,
        code: "game-not-found",
        message: "This game can no longer be found.",
      };
    }
    const table = readTable(game);
    const { state, recent } = table;
    const seatId = seatOf(table, member._id) ?? null;
    const holderOf = (id: string) => table.seats.find((s) => s.seatId === id);

    const projection = projectChange(
      state,
      {
        events: table.log,
        viewSalt: game.viewSalt,
        showActionsToAll: loadGameMeta(state.rulesId).showActionsToAll === true,
      },
      {
        events: recent.flatMap((batch) => batch.events),
        statesAfter: recent.flatMap((batch) => batch.states),
        lastAction: recent.at(-1)?.lastAction,
      }
    );
    const viewed = projection.forViewer({
      viewerId: seatId ?? SPECTATOR_VIEW_ID,
      ...(seatId ? { seatId } : {}),
      context: {
        seatOwnerLabel: (id) => holderOf(id)?.name,
        seatPresence: (id) => {
          const seat = state.players.find((player) => player.id === id);
          if (!seat || seat.bot) return undefined;
          return holderOf(id)?.memberId ? "here" : "open";
        },
      },
    });
    const { lastViewEvents = [], lastAction } = viewed;
    // Changes carry these per batch; the view is the state alone.
    const view: Record<string, unknown> = { ...viewed };
    delete view.lastViewEvents;
    delete view.lastFatalErrors;
    delete view.lastAction;

    // `lastViewEvents` holds every batch's events but fatal errors, in order.
    let next = 0;
    const changes: ViewChange[] = recent.map((batch) => {
      const fatalErrors = batch.events.filter(
        (event) => event.type === "fatal-error"
      );
      const count = batch.events.length - fatalErrors.length;
      const viewEvents = (lastViewEvents as unknown[]).slice(
        next,
        next + count
      );
      next += count;
      return {
        version: batch.version,
        from: batch.version - batch.events.length,
        viewEvents,
        fatalErrors,
      };
    });

    const snapshot: TableSnapshot = {
      view: view as ViewerPayload,
      changes,
      ...(lastAction ? { lastAction } : {}),
      seats: seatStatusOf(state, {
        isOccupied: (player) => player.bot || !!holderOf(player.id)?.memberId,
        ownerLabel: (id) => holderOf(id)?.name,
      }),
      seatId,
    };
    return { ok: true, snapshotJson: JSON.stringify(snapshot) };
  },
});
