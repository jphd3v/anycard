import "./lib/engine.js";
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { runIntentStep } from "../backend/src/intent-step.js";
import { projectSeat } from "../backend/src/view-projection.js";
import { loadGameMeta } from "../backend/src/game-meta.js";
import {
  chooseBySimulation,
  getAiDecisionContext,
} from "../backend/src/ai/ai-policy.js";
import { AI_BUDGET } from "../backend/src/ai/ai-turn.js";
import type { GameEvent, GameState } from "../shared/schemas.js";

export const replay = internalMutation({
  args: { saveJson: v.string(), botAt: v.optional(v.number()) },
  handler: async (_ctx, { saveJson, botAt }) => {
    const save = JSON.parse(saveJson);
    const t0 = performance.now();
    let state: GameState = {
      ...loadAndValidateGameConfig(save.rulesId, save.seed),
      gameId: save.gameId,
    };
    state.players = state.players.map((p) => ({
      ...p,
      bot: save.bots.includes(p.id),
    }));
    const log: GameEvent[] = [];
    let worstStep = 0;
    let botMs: number | null = null;
    let botCandidates = 0;
    for (const [index, move] of save.moves.entries()) {
      if (botAt !== undefined && index === botAt && state.currentPlayer) {
        const seat = state.currentPlayer;
        const tb = performance.now();
        const inputs = {
          events: log,
          viewSalt: "spike",
          showActionsToAll:
            loadGameMeta(state.rulesId).showActionsToAll === true,
        };
        const projection = projectSeat(state, inputs, seat);
        const { candidates } = getAiDecisionContext(projection);
        botCandidates = candidates.length;
        await chooseBySimulation(
          {
            gameId: state.gameId,
            rulesId: state.rulesId,
            playerId: seat,
            view: projection.view,
            candidates,
            turnNumber: index,
            table: { state, events: log, viewSalt: "spike" },
          },
          { status: () => {} },
          AI_BUDGET
        );
        botMs = performance.now() - tb;
      }
      const ts = performance.now();
      const step = await runIntentStep(
        state,
        log,
        { ...move, gameId: save.gameId },
        { eventId: (i) => log.length + i + 1 }
      );
      worstStep = Math.max(worstStep, performance.now() - ts);
      if (!step.ok) return { refusedAt: index, step };
      log.push(...step.applied.map((a) => a.event));
      state = step.applied.at(-1)?.stateAfter ?? state;
    }
    return {
      rulesId: save.rulesId,
      moves: save.moves.length,
      replayMs: Math.round(performance.now() - t0),
      worstStepMs: Math.round(worstStep),
      botMs: botMs === null ? null : Math.round(botMs),
      botCandidates,
      stateBytes: JSON.stringify(state).length,
      hasCrypto: typeof crypto?.getRandomValues === "function",
      hasSubtle: typeof crypto?.subtle?.digest === "function",
      hasTextEncoder: typeof TextEncoder === "function",
      hasStructuredClone: typeof structuredClone === "function",
    };
  },
});
