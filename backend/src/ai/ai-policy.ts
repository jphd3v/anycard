// backend/src/ai/ai-policy.ts

import type {
  ClientIntent,
  GameState,
  GameView as PlayerGameView,
} from "../../../shared/schemas.js";
import type { EventLog } from "../event-log.js";
import type { SeatProjection } from "../view-projection.js";
import { GAME_PLUGINS } from "../rules/registry.js";
import { legalIntentsForPlayer } from "../rule-engine.js";
import { toViewIntent } from "../view-ids.js";
import { scoreIntents, type SimulationBudget } from "./simulation-bot.js";
import type { StatusSource, StatusTone } from "../session/notifier.js";
import { withoutUndos } from "./undo.js";

/**
 * The bot's decision module. Given a seat's view and legal intents it picks
 * one intent. It writes nothing to the game; callers submit the chosen intent
 * through the intent pipeline.
 */

/**
 * One legal move the bot may choose. Ids are opaque and sequential (c0, c1,
 * ...) and carry no game data, so nothing can build a valid one from the
 * view; a chooser can only pick from the list it was given.
 */
export type AiIntentCandidate = { id: string; intent: ClientIntent };

export interface AiPolicyInput {
  gameId: string;
  rulesId: string;
  playerId: string;
  view: PlayerGameView;
  candidates: AiIntentCandidate[];
  turnNumber: number;
  /**
   * The table as the engine holds it, for policies that simulate. Only the
   * host running the engine supplies it; the seat's view stays the contract.
   */
  table?: { state: GameState; events: EventLog; viewSalt: string };
}

/** Where a decision reports what it did. */
export interface AiDecisionReport {
  status(message: string, tone: StatusTone, source: StatusSource): void;
}

function isPassAction(intent: ClientIntent): boolean {
  return (
    intent.type === "action" && intent.action.trim().toLowerCase() === "pass"
  );
}

function pickDefaultCandidate(
  candidates: AiIntentCandidate[]
): AiIntentCandidate | undefined {
  if (candidates.length === 0) return undefined;
  const nonPass = candidates.find(
    (candidate) => !isPassAction(candidate.intent)
  );
  return nonPass ?? candidates[0];
}

/**
 * Sorts intents deterministically to ensure stable ID assignment.
 */
function sortIntents(intents: ClientIntent[]): ClientIntent[] {
  return [...intents].sort((a, b) => {
    // 1. Sort by type
    if (a.type !== b.type) return a.type.localeCompare(b.type);

    // 2. Sort by action/pile/card specific fields
    if (a.type === "action" && b.type === "action") {
      return a.action.localeCompare(b.action);
    }

    if (a.type === "move" && b.type === "move") {
      if (a.fromPileId !== b.fromPileId)
        return a.fromPileId.localeCompare(b.fromPileId);
      if (a.toPileId !== b.toPileId)
        return a.toPileId.localeCompare(b.toPileId);

      // XOR cardId vs cardIds
      const aId = a.cardId ?? 0;
      const targetCardId = b.cardId ?? 0;
      if (aId !== targetCardId) return aId - targetCardId;

      const aIds = (a.cardIds ?? []).join(",");
      const bIds = (b.cardIds ?? []).join(",");
      return aIds.localeCompare(bIds);
    }

    return 0;
  });
}

/**
 * The bot's candidates from the seat's projection: its legal intents, in that
 * seat's card ids, sorted so ids are stable. A bot never starts the game.
 */
export function getAiDecisionContext(seat: SeatProjection): {
  candidates: AiIntentCandidate[];
} {
  const candidates = sortIntents(seat.legalIntents)
    .filter(
      (intent) => !(intent.type === "action" && intent.action === "start-game")
    )
    .map((intent, index) => ({ id: `c${index}`, intent }));
  return { candidates };
}

/**
 * Picks the backend AI's intent from `input.candidates`: the only candidate
 * when there is one (announced if the game asks), otherwise the first
 * candidate that is not a pass.
 */
export function chooseAiIntent(
  input: AiPolicyInput,
  report: AiDecisionReport
): ClientIntent | null {
  const { playerId, candidates, view } = input;

  if (candidates.length === 0) {
    console.log(
      `AI ${playerId} has no candidates (game may not have started yet); skipping AI move.`
    );
    return null;
  }

  if (candidates.length === 1) {
    const aiSupport = GAME_PLUGINS[input.rulesId]?.aiSupport;
    const announcement = aiSupport?.announceOnlyMove?.(
      view.rulesState,
      candidates[0].intent
    );
    if (announcement) report.status(announcement, "info", "engine");
    return candidates[0].intent;
  }

  return pickDefaultCandidate(candidates)?.intent ?? null;
}

/**
 * Picks the candidate whose simulated playouts turn out best for the seat
 * (`simulation-bot.ts`). With one candidate, no table, or no difference
 * between the candidates, it falls back to `chooseAiIntent`.
 */
export async function chooseBySimulation(
  input: AiPolicyInput,
  report: AiDecisionReport,
  budget: SimulationBudget
): Promise<ClientIntent | null> {
  const { table, candidates, playerId } = input;
  if (!table || candidates.length <= 1) return chooseAiIntent(input, report);

  const byView = new Map(
    candidates.map((candidate) => [JSON.stringify(candidate.intent), candidate])
  );
  const pairs = withoutUndos(
    legalIntentsForPlayer(table.state, table.events, playerId)
      .map((engine) => ({
        engine,
        candidate: byView.get(
          JSON.stringify(toViewIntent(engine, table.viewSalt, playerId))
        ),
      }))
      .filter(
        (
          pair
        ): pair is { engine: ClientIntent; candidate: AiIntentCandidate } =>
          pair.candidate !== undefined
      ),
    table.events,
    playerId,
    (pair) => pair.engine,
    (pileId) => table.state.piles[pileId]?.ownerId === playerId
  );
  // Without the moves undoing its own, the bot chooses among the rest.
  const choosing =
    pairs.length > 0
      ? { ...input, candidates: pairs.map((pair) => pair.candidate) }
      : input;
  if (pairs.length === 1) return pairs[0].candidate.intent;
  if (pairs.length === 0) return chooseAiIntent(input, report);

  const scores = await scoreIntents({
    state: table.state,
    events: table.events,
    seat: playerId,
    intents: pairs.map((pair) => pair.engine),
    seed: `${table.state.seed ?? ""}:${input.turnNumber}:${playerId}`,
    budget,
  });
  const best = Math.max(...scores.map((scored) => scored.score));
  if (scores.every((scored) => scored.score === best)) {
    return chooseAiIntent(choosing, report);
  }
  return pairs[scores.findIndex((scored) => scored.score === best)].candidate
    .intent;
}
