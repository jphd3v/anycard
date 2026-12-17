import { isOver } from "../../shared/outcome.js";
import type {
  ClientIntent,
  GameEvent,
  GameState,
} from "../../shared/schemas.js";
import { GameEventSchema } from "../../shared/schemas.js";
import { phrase, type Text } from "../../shared/phrase.js";
import type { EngineEvent } from "../../shared/validation.js";
import { legalIntentsForPlayer, validateMove } from "./rule-engine.js";
import { buildValidationState } from "./validation-state.js";
import { GAME_PLUGINS } from "./rules/registry.js";
import { applyEvent } from "./event-application.js";
import { appendToLog, type EventLog } from "./event-log.js";
import { resolveEventAttribution } from "./event-attribution.js";

/**
 * The intent step: what one engine-id intent does to a game, computed without
 * touching any store. The live intent pipeline and the integration runners
 * both call it, so scenarios exercise exactly the checks production runs:
 *
 *   pre-validate → rule-validate → parse and attribute each engine event →
 *   check it fits the working state → fold it in
 *
 * Nothing is committed: callers append `applied` to the log in one go.
 */

export type AppliedEvent = {
  /** As the rule module emitted it; what viewers animate. */
  engineEvent: EngineEvent;
  /** As the log stores it. */
  event: GameEvent;
  stateAfter: GameState;
};

export type IntentStepResult =
  | { ok: true; applied: AppliedEvent[] }
  /** Pre-validation or the rule module refused the intent. */
  | { ok: false; kind: "invalid"; reason: Text }
  /** An accepted intent's events could not be applied; nothing is kept. */
  | { ok: false; kind: "engine"; message: string };

export type IntentStepOptions = {
  /** Id for the `index`-th event of the batch. */
  eventId: (index: number) => number;
};

export async function runIntentStep(
  state: GameState,
  log: EventLog,
  intent: ClientIntent,
  options: IntentStepOptions
): Promise<IntentStepResult> {
  const preRejection = preValidateIntent(state, log, intent);
  if (preRejection) return { ok: false, kind: "invalid", reason: preRejection };

  const validation = await validateMove(state, log, intent);
  if (!validation.valid) {
    return {
      ok: false,
      kind: "invalid",
      reason: validation.reason ?? phrase("That move isn't allowed."),
    };
  }

  const { eventId } = options;
  const attributionContext = { directMoveAssigned: false };
  const applied: AppliedEvent[] = [];
  let workingState = state;
  let nextIndex = 0;

  /** Folds one engine event in; a result is the failure that stops the step. */
  const fold = (engineEvent: EngineEvent): IntentStepResult | null => {
    let event: GameEvent;
    try {
      event = GameEventSchema.parse({
        id: eventId(nextIndex++),
        gameId: state.gameId,
        playerId: intent.playerId,
        ...resolveEventAttribution(intent, engineEvent, attributionContext),
        ...engineEvent,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Invalid dealer event";
      return {
        ok: false,
        kind: "engine",
        message: `Engine refused the move: invalid engine event: ${message}`,
      };
    }

    // Committing the rest of a batch without this event would leave the
    // rules' state disagreeing with the piles, so the whole move is refused.
    const fit = checkEventFits(workingState, event);
    if (fit) {
      return {
        ok: false,
        kind: "engine",
        message: `Engine refused the move: engine event doesn't fit: ${fit}`,
      };
    }

    try {
      workingState = applyEvent(workingState, event);
    } catch (error) {
      const message = `Engine error applying ${engineEvent.type}: ${
        error instanceof Error ? error.message : String(error)
      }`;
      return { ok: false, kind: "engine", message };
    }
    applied.push({ engineEvent, event, stateAfter: workingState });
    return null;
  };

  const moduleEvents = validation.engineEvents ?? [];
  for (const engineEvent of moduleEvents) {
    const failed = fold(engineEvent);
    if (failed) return failed;
  }

  // A module that derives its table display has it shown after every move
  // that changed something, from the state the move left.
  const deriveDisplay = GAME_PLUGINS[state.rulesId]?.ruleModule.deriveDisplay;
  if (deriveDisplay && moduleEvents.length > 0) {
    const shown = deriveDisplay(
      buildValidationState(
        workingState,
        appendToLog(
          log,
          applied.map((entry) => entry.event)
        ),
        intent
      )
    );
    const display: EngineEvent[] = [
      { type: "set-actions", actions: shown.actions },
      { type: "set-scoreboards", scoreboards: shown.scoreboards },
    ];
    for (const engineEvent of display) {
      const failed = fold(engineEvent);
      if (failed) return failed;
    }
  }

  return { ok: true, applied };
}

/**
 * An action the rules list for a seat that is not to move, such as calling
 * one's last card, is theirs to judge; moves always wait for the turn.
 */
function offeredOutOfTurn(
  state: GameState,
  log: EventLog,
  intent: ClientIntent
): boolean {
  if (intent.type !== "action") return false;
  return legalIntentsForPlayer(state, log, intent.playerId).some(
    (offered) => offered.type === "action" && offered.action === intent.action
  );
}

/**
 * Cheap checks every game shares, run before the rule module sees the
 * intent. Returns the rejection reason, or null to continue.
 */
function preValidateIntent(
  state: GameState,
  log: EventLog,
  intent: ClientIntent
): Text | null {
  if (isOver(state)) {
    return phrase("The game is over.");
  }

  // Any seated player may kick off the game regardless of turn assignment.
  const isStartGame =
    intent.type === "action" && intent.action === "start-game";
  if (
    !isStartGame &&
    state.currentPlayer &&
    intent.playerId !== state.currentPlayer &&
    !offeredOutOfTurn(state, log, intent)
  ) {
    return phrase("It's not your turn yet.");
  }

  if (intent.type !== "move") return null;

  const hasCardId = intent.cardId !== undefined;
  const cardIds =
    intent.cardIds ?? (intent.cardId !== undefined ? [intent.cardId] : []);
  if (cardIds.length === 0) {
    return "Must specify either 'cardId' or a non-empty 'cardIds' array.";
  }
  if (hasCardId && intent.cardIds && intent.cardIds.length > 0) {
    return "Cannot specify both 'cardId' and 'cardIds'.";
  }
  if (new Set(cardIds).size !== cardIds.length) {
    return "Each card may appear only once in 'cardIds'.";
  }

  // Same-pile moves are only meaningful as reorders.
  const hasTargetIndex = typeof intent.targetIndex === "number";
  if (intent.fromPileId === intent.toPileId && !hasTargetIndex) {
    return phrase("The card is already in that pile.");
  }

  const fromPile = state.piles[intent.fromPileId];
  if (!fromPile) return `Pile '${intent.fromPileId}' does not exist.`;
  if (cardIds.some((cardId) => !fromPile.cardIds.includes(cardId))) {
    return phrase("That card isn't there any more.");
  }
  return null;
}

/** Returns why `event` can't apply to `state`, or null when it can. */
function checkEventFits(state: GameState, event: GameEvent): string | null {
  if (event.type === "set-pile-visibility") {
    return state.piles[event.pileId]
      ? null
      : `Pile "${event.pileId}" missing when applying set-pile-visibility.`;
  }
  if (event.type !== "move-cards") return null;

  const fromPile = state.piles[event.fromPileId];
  if (!fromPile) {
    return `Pile "${event.fromPileId}" missing when applying dealer event.`;
  }
  const missingCards = event.cardIds.filter(
    (cardId) => !fromPile.cardIds.includes(cardId)
  );
  if (missingCards.length > 0) {
    return `Attempted to move cards [${missingCards.join(
      ", "
    )}] from pile "${event.fromPileId}" but they are not present`;
  }
  return null;
}
