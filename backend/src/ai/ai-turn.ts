// backend/src/ai/ai-turn.ts

import { isOver } from "../../../shared/outcome.js";
import type { ClientIntent, Player } from "../../../shared/schemas.js";
import { getHumanTurnNumber, projectState } from "../state.js";
import { projectSeat } from "../view-projection.js";
import { projectionInputs } from "../projection-inputs.js";
import {
  chooseBySimulation,
  getAiDecisionContext,
  type AiDecisionReport,
  type AiPolicyInput,
} from "./ai-policy.js";
import { reportFatalError, submitIntent } from "../session/intent-pipeline.js";
import { notifier } from "../session/notifier.js";
import { describeLifecycle } from "../../../shared/lifecycle.js";

/** Bots wait at least this long per move so people can follow the table. */
const AI_MIN_TURN_MS = 300;

/** Chooses the backend AI's intent; null when there is nothing legal to do. */
export type AiTurnPolicy = (
  input: AiPolicyInput,
  report: AiDecisionReport
) => Promise<ClientIntent | null>;

/**
 * The bot's search budget per move. A fixed amount of work, so the same table
 * always gets the same move; 300 moves keep the heaviest games near a quarter
 * of a second on a laptop.
 */
export const AI_BUDGET = { samples: 16, playoutMoves: 200, maxSteps: 300 };

const simulationPolicy: AiTurnPolicy = (input, report) =>
  chooseBySimulation(input, report, AI_BUDGET);

/**
 * Plays one backend AI turn for `playerId` if it is still that seat's turn:
 * asks `policy` for an intent and submits it through the intent pipeline.
 * Log entries, toasts and fatal errors reach clients through the session
 * notifier.
 */
export async function runAiTurn(
  gameId: string,
  playerId: string,
  policy: AiTurnPolicy = simulationPolicy,
  minTurnMs: number = AI_MIN_TURN_MS
): Promise<void> {
  const turnNumber = getHumanTurnNumber(gameId);
  const startedAt = Date.now();
  // Re-load game; state may have changed since scheduling.
  const game = projectState(gameId);
  if (!game) {
    console.error("AI turn: game not found", { gameId, playerId });
    return;
  }

  const currentPlayerId = game.currentPlayer;
  const canStartGameWithoutTurn = describeLifecycle(game).awaitingStart;

  if (!currentPlayerId || currentPlayerId !== playerId) {
    if (!(canStartGameWithoutTurn && currentPlayerId === null)) {
      // Turn changed while we waited; abort.
      return;
    }
  }

  const seat = game.players.find((s: Player) => s.id === playerId);
  if (!seat || !seat.bot) {
    // Seat no longer AI
    return;
  }

  if (isOver(game)) {
    return;
  }

  console.log(`AI turn starting for player ${playerId} in game ${gameId}`);

  // The seat's own view and legal moves, as a human in the seat would get.
  const inputs = projectionInputs(game);
  const seatProjection = projectSeat(game, inputs, playerId);
  const { view } = seatProjection;
  const { candidates } = getAiDecisionContext(seatProjection);

  const policyInput: AiPolicyInput = {
    gameId,
    rulesId: game.rulesId,
    playerId,
    view,
    candidates,
    turnNumber,
    table: { state: game, events: inputs.events, viewSalt: inputs.viewSalt },
  };
  const report: AiDecisionReport = {
    status: (message, tone, source) =>
      notifier.status(gameId, message, tone, source),
  };

  let chosenIntent: ClientIntent | null;
  try {
    chosenIntent = await policy(policyInput, report);
  } catch (err) {
    console.error("Unexpected error while choosing AI intent", err);
    await reportFatalError(
      gameId,
      `AI for player ${playerId} failed unexpectedly while choosing a move.`,
      "ai"
    );
    return;
  }

  if (!chosenIntent) {
    console.error("AI turn: no legal intent", { gameId, playerId });
    // No intent = AI completely stuck → treat as fatal for now.
    await reportFatalError(
      gameId,
      `AI for player ${playerId} could not find any legal moves.`,
      "ai"
    );
    return;
  }

  console.log("AI turn: executing intent", { playerId, intent: chosenIntent });

  // Feed into the normal intent pipeline as if this player sent it
  const result = await submitIntent(chosenIntent, (state, intent) => {
    const actingSeat = state.players.find((s) => s.id === playerId);
    if (
      actingSeat &&
      actingSeat.bot &&
      intent.type === "action" &&
      intent.action === "start-game"
    ) {
      return { ok: false, message: "AI seats cannot start the game" };
    }
    return { ok: true, intent };
  });

  if (!result.ok) {
    const reason = result.kind === "invalid" ? result.reason : result.message;
    console.error("AI turn: intent rejected", { gameId, playerId, reason });

    await reportFatalError(
      gameId,
      `AI for player ${playerId} produced an invalid move that was rejected by game validation.`,
      "ai"
    );

    return;
  }

  console.log("AI turn: intent applied", { playerId });

  const remaining = minTurnMs - (Date.now() - startedAt);
  if (remaining > 0) {
    await new Promise((resolve) => setTimeout(resolve, remaining));
  }
}
