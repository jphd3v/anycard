import "./lib/engine.js";
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { phrase, seatRef } from "../shared/phrase.js";
import { membersHere } from "./lib/presence";
import { awaySeatToMove, readTable, saveTable, setSeatBot } from "./lib/table";

/**
 * A turn that waited `AWAY_TURN_MS` for a person who is away goes to a bot,
 * so the others can play on. The seat stays theirs: joining again takes it
 * back. Runs only for the revision it was scheduled for.
 */
export const awayCheck = internalMutation({
  args: { gameId: v.id("games"), revision: v.number() },
  handler: async (ctx, { gameId, revision }) => {
    const game = await ctx.db.get(gameId);
    if (!game || game.revision !== revision) return;
    const table = readTable(game);
    const seatId = awaySeatToMove(table, await membersHere(ctx, gameId));
    if (!seatId) return;
    setSeatBot(table, seatId, true);
    table.notice = phrase("A bot plays for {player} until they are back.", {
      player: seatRef(seatId),
    });
    await saveTable(ctx, table);
  },
});
