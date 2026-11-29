// backend/src/ai/ai-scheduler.ts

import { isOver } from "../../../shared/outcome.js";
import { projectState } from "../state.js";
import { runAiTurn } from "./ai-turn.js";
import { describeLifecycle } from "../../../shared/lifecycle.js";

// Track which games currently have an AI move in progress to avoid double scheduling.
const aiInFlight = new Set<string>(); // gameId

// If scheduling is requested while an AI turn is already in flight, remember it and
// re-attempt scheduling once the in-flight turn completes. This prevents AI→AI
// handoffs from getting stuck when the next-turn scheduler fires during an async
// wait inside the current AI turn.
const pendingReschedule = new Set<string>(); // gameId

function maybeRunPendingReschedule(gameId: string): void {
  if (!pendingReschedule.has(gameId)) return;

  // Clear first to avoid loops if scheduling immediately re-requests.
  pendingReschedule.delete(gameId);
  maybeScheduleAiTurn(gameId);
}

export function maybeScheduleAiTurn(gameId: string): void {
  const game = projectState(gameId);

  // Avoid duplicate scheduling
  if (aiInFlight.has(gameId)) {
    pendingReschedule.add(gameId);
    return;
  }
  if (!game) {
    return;
  }

  // Games that wait for start-game don't get AI turns before the deal.
  if (describeLifecycle(game).awaitingStart) {
    return;
  }

  const currentPlayerId = game.currentPlayer;
  if (!currentPlayerId) {
    return;
  }

  const seat = game.players.find((s) => s.id === currentPlayerId);
  if (!seat || !seat.bot) {
    return;
  }

  if (isOver(game)) {
    return;
  }

  aiInFlight.add(gameId);

  // Use a 0ms timeout just to break call-stack recursion; human-ish delay is handled
  // inside runAiTurn.
  setTimeout(() => {
    runAiTurn(gameId, currentPlayerId)
      .finally(() => {
        aiInFlight.delete(gameId);
        maybeRunPendingReschedule(gameId);
      })
      .catch((error: unknown) => console.error("AI turn failed", error));
  }, 0);
}
