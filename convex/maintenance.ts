import "./lib/engine.js";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import type { ClientIntent } from "../shared/schemas.js";
import { intentOf, saveOf } from "./lib/saves";
import { loadTable, movesOf, restartTable, saveTable } from "./lib/table";

/** Games a rebuild or a cleanup handles per call. */
const BATCH = 100;
/** A table nobody dealt cards at, this long after its last change, is cleared. */
const STALE_OPEN_TABLE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Replays one game's moves with the current rules (docs/adr/0006). A game the
 * rules replay as before is left alone. For one they refuse a move in, the
 * full record is kept aside and the game goes on from the moves they accept.
 */
export const rebuildGame = internalMutation({
  args: { gameId: v.id("games") },
  handler: async (
    ctx,
    { gameId }
  ): Promise<"unchanged" | "rebuilt" | "cut"> => {
    const table = await loadTable(ctx, gameId);
    const stored = await movesOf(ctx, gameId);
    const before = { state: table.game.stateJson, version: table.game.version };
    const refusal = await restartTable(
      table,
      stored.map(intentOf) as ClientIntent[]
    );
    if (!refusal) {
      const same =
        JSON.stringify(table.state) === before.state &&
        table.log.count === before.version;
      if (same) return "unchanged";
    } else {
      await ctx.db.insert("keptGames", {
        gameId,
        keptAt: Date.now(),
        saveJson: JSON.stringify(
          saveOf(table.game, JSON.parse(before.state), stored)
        ),
      });
      console.warn("[rebuild] cut game", gameId, "at move", refusal.at);
    }
    await saveTable(ctx, table);
    return refusal ? "cut" : "rebuilt";
  },
});

/** After a deploy: rebuilds every game that has not finished, one call each. */
export const rebuildUnfinished = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    let count = 0;
    for (const phase of ["playing", "open"] as const) {
      const rows = await ctx.db
        .query("tables")
        .withIndex("by_phase", (q) => q.eq("phase", phase))
        .take(1000);
      for (const row of rows) {
        await ctx.scheduler.runAfter(0, internal.maintenance.rebuildGame, {
          gameId: row.gameId,
        });
        count += 1;
      }
    }
    return count;
  },
});

/** Clears tables nobody started, long after anyone looked at them. */
export const clearStaleTables = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - STALE_OPEN_TABLE_MS;
    const stale = await ctx.db
      .query("tables")
      .withIndex("by_phase", (q) =>
        q.eq("phase", "open").lt("updatedAt", cutoff)
      )
      .take(BATCH);
    for (const row of stale) {
      const game = await ctx.db.get(row.gameId);
      if (game && game.moveCount === 0) {
        const seatings = await ctx.db
          .query("seatings")
          .withIndex("by_game", (q) => q.eq("gameId", game._id))
          .collect();
        for (const seating of seatings) await ctx.db.delete(seating._id);
        await ctx.db.delete(game._id);
      }
      await ctx.db.delete(row._id);
    }
    if (stale.length === BATCH) {
      await ctx.scheduler.runAfter(
        0,
        internal.maintenance.clearStaleTables,
        {}
      );
    }
  },
});
