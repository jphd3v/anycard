import "./lib/engine.js";
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import type { ClientIntent } from "../shared/schemas.js";
import { projectSeat } from "../backend/src/view-projection.js";
import { loadGameMeta } from "../backend/src/game-meta.js";
import {
  chooseBySimulation,
  getAiDecisionContext,
  type AiIntentCandidate,
} from "../backend/src/ai/ai-policy.js";
import { AI_BUDGET } from "../backend/src/ai/ai-turn.js";
import {
  applyIntent,
  botToMove,
  readTable,
  recordFatalError,
  saveTable,
} from "./lib/table";

/**
 * Plays one bot turn. Scheduled by every change that leaves the turn with a
 * bot, for the game's revision then; any later change makes this run stale,
 * and the change that made it stale schedules its own turn.
 */
export const play = internalMutation({
  args: { gameId: v.id("games"), revision: v.number() },
  handler: async (ctx, { gameId, revision }) => {
    const game = await ctx.db.get(gameId);
    if (!game || game.revision !== revision) return;
    const table = readTable(game);
    const seatId = botToMove(table.state);
    if (!seatId) return;

    let candidates: AiIntentCandidate[];
    let chosen: ClientIntent | null = null;
    try {
      const inputs = {
        events: table.log,
        viewSalt: game.viewSalt,
        showActionsToAll:
          loadGameMeta(table.state.rulesId).showActionsToAll === true,
      };
      const seat = projectSeat(table.state, inputs, seatId);
      candidates = getAiDecisionContext(seat).candidates;
      try {
        chosen = await chooseBySimulation(
          {
            gameId,
            rulesId: table.state.rulesId,
            playerId: seatId,
            view: seat.view,
            candidates,
            turnNumber: table.turn.turnNumber,
            table: {
              state: table.state,
              events: table.log,
              viewSalt: game.viewSalt,
            },
          },
          { status: () => {} },
          AI_BUDGET
        );
      } catch (error) {
        console.error("Unexpected error while choosing AI intent", error);
      }
    } catch (error) {
      console.error(
        "AI turn: the rules failed to list the seat's moves",
        error
      );
      recordFatalError(
        table,
        `The rules failed while listing the moves of player ${seatId}.`,
        "ai"
      );
      await saveTable(ctx, table);
      return;
    }

    // The policy's choice first, then the seat's other candidates in order: a
    // bad choice must not stop the table while a legal move exists.
    const attempts = [
      ...(chosen ? [chosen] : []),
      ...candidates
        .map((candidate) => candidate.intent)
        .filter((intent) => intent !== chosen),
    ];
    if (attempts.length === 0) {
      recordFatalError(
        table,
        `AI for player ${seatId} could not find any legal moves.`,
        "ai"
      );
      await saveTable(ctx, table);
      return;
    }
    for (const intent of attempts) {
      const rejection = await applyIntent(table, intent);
      if (!rejection) {
        await saveTable(ctx, table);
        return;
      }
      console.error("AI turn: intent rejected", { gameId, seatId, rejection });
    }
    recordFatalError(
      table,
      `AI for player ${seatId} found no move that game validation accepts.`,
      "ai"
    );
    await saveTable(ctx, table);
  },
});
