import "./lib/engine.js";
import { v } from "convex/values";
import { query, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import {
  SAVED_GAME_FORMAT,
  type ClientIntent,
  type GameEvent,
  type GameLogFetchAck,
  type GameState,
  type PersistedExecutedIntent,
  type SavedGame,
  type SavedMove,
} from "../shared/schemas.js";
import { isOver } from "../shared/outcome.js";
import { runIntentStep } from "../backend/src/intent-step.js";
import { trimLogTail, type LogWindow } from "../backend/src/event-log.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { buildDeterministicGameLog } from "../backend/src/game-log.js";
import { GAME_PLUGINS } from "../backend/src/rules/registry.js";
import { currentMember } from "./lib/access";
import { readTable, seatOf } from "./lib/table";

/**
 * A game's history is its moves (docs/adr/0006): the log and the save are
 * both worked out from them on request, so a move writes nothing more.
 */

async function movesOf(ctx: QueryCtx, game: Doc<"games">) {
  return await ctx.db
    .query("moves")
    .withIndex("by_game_seq", (q) => q.eq("gameId", game._id))
    .collect();
}

const intentOf = (move: Doc<"moves">) =>
  JSON.parse(move.intentJson) as ClientIntent;

function toSavedMove(intent: ClientIntent): SavedMove {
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

/** The deal the game started from, with the same seats run by bots. */
function startOf(game: Doc<"games">, current: GameState): GameState {
  const bots = new Map(current.players.map((p) => [p.id, p.bot]));
  const dealt = loadAndValidateGameConfig(game.rulesId, game.seed);
  return {
    ...dealt,
    gameId: current.gameId,
    players: dealt.players.map((p) => ({ ...p, bot: bots.get(p.id) ?? p.bot })),
  };
}

/** What the viewer's seat may read of the game so far; members at the table only. */
export const log = query({
  args: { gameId: v.string() },
  handler: async (ctx, { gameId }): Promise<GameLogFetchAck> => {
    const member = await currentMember(ctx);
    const id = ctx.db.normalizeId("games", gameId);
    const game = id ? await ctx.db.get(id) : null;
    if (!member || !game) return { ok: false, message: "Game not found" };
    const table = readTable(game);
    const viewerId = seatOf(table, member._id);
    if (!viewerId)
      return { ok: false, message: "You are not joined to this game" };

    const initialState = startOf(game, table.state);
    let state = initialState;
    let window: LogWindow = { count: 0, tail: [] };
    const events: GameEvent[] = [];
    const executedIntents: PersistedExecutedIntent[] = [];
    for (const move of await movesOf(ctx, game)) {
      const intent = intentOf(move);
      const step = await runIntentStep(state, window, intent, {
        eventId: (index) => window.count + index + 1,
      });
      // A move the rules refuse now ends the replay, as a restore would.
      if (!step.ok) break;
      const applied = step.applied.map((entry) => entry.event);
      events.push(...applied);
      window = {
        count: window.count + applied.length,
        tail: trimLogTail([...window.tail, ...applied]),
      };
      state = step.applied.at(-1)?.stateAfter ?? state;
      executedIntents.push({
        ...intent,
        turnNumber: move.turnNumber,
        timestamp: new Date(move.at).toISOString(),
      } as PersistedExecutedIntent);
    }
    return {
      ok: true,
      gameId,
      generatedAt: new Date().toISOString(),
      entries: buildDeterministicGameLog(
        initialState,
        events,
        GAME_PLUGINS[game.rulesId],
        { executedIntents, viewerId }
      ),
    };
  },
});

/** The game as a save (format 1): the seeded start, the bots and the moves. */
export const exportSave = query({
  args: { gameId: v.string() },
  handler: async (ctx, { gameId }): Promise<SavedGame | null> => {
    const member = await currentMember(ctx);
    const id = ctx.db.normalizeId("games", gameId);
    const game = id ? await ctx.db.get(id) : null;
    if (!member || !game) return null;
    const table = readTable(game);
    if (!seatOf(table, member._id)) return null;
    return {
      format: SAVED_GAME_FORMAT,
      gameId,
      rulesId: game.rulesId,
      seed: game.seed,
      bots: table.state.players.filter((p) => p.bot).map((p) => p.id),
      moves: (await movesOf(ctx, game)).map((m) => toSavedMove(intentOf(m))),
      savedAt: new Date().toISOString(),
      finished: isOver(table.state),
    };
  },
});
