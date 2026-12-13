import { isOver, outcomeOf } from "../../../shared/outcome.js";
import assert from "node:assert/strict";

import type {
  ClientIntent,
  GameEvent,
  GameState,
} from "../../../shared/schemas.js";
import { GameEventPayloadSchema } from "../../../shared/schemas.js";
import { filterActionsByLegalIntents } from "../../../backend/src/util/actions.js";

export type LegalIntentLister = (
  state: GameState,
  events: GameEvent[],
  playerId: string
) => ClientIntent[];

/** Actions a game may offer a seat whose turn it isn't. */
const OUT_OF_TURN_ACTIONS = new Set([
  "start-game",
  "call-last-card",
  "exchange-trump",
]);

function isGloballyAllowedAction(intent: ClientIntent): boolean {
  return intent.type === "action" && OUT_OF_TURN_ACTIONS.has(intent.action);
}

export function assertEngineEventPayloads(
  events: GameEvent[],
  context: string
): void {
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const parsed = GameEventPayloadSchema.safeParse(event);
    assert.ok(
      parsed.success,
      `[integration] ${context}: invalid engine event payload at index ${index}: ${parsed.error?.message ?? "unknown schema error"}`
    );
    // A tie named as a winner ("Tie") would count as a win by a seat of that name.
    if (
      event.type === "set-winner" &&
      /\b(tie|draw)\b/i.test(event.winner ?? "")
    ) {
      assert.equal(
        outcomeOf(event)?.kind,
        "tie",
        `[integration] ${context}: set-winner names '${event.winner}' but its outcome is not a tie`
      );
    }
  }
}

export function assertCardConservation(
  state: GameState,
  context: string
): void {
  const expectedIds = Object.keys(state.cards).map((id) => Number(id));
  const expectedSet = new Set(expectedIds);
  const seenCounts = new Map<number, number>();

  for (const [pileId, pile] of Object.entries(state.piles)) {
    for (const cardId of pile.cardIds) {
      assert.ok(
        expectedSet.has(cardId),
        `[integration] ${context}: pile '${pileId}' contains unknown cardId ${cardId}`
      );
      seenCounts.set(cardId, (seenCounts.get(cardId) ?? 0) + 1);
    }
  }

  for (const cardId of expectedIds) {
    const count = seenCounts.get(cardId) ?? 0;
    assert.equal(
      count,
      1,
      `[integration] ${context}: card ${cardId} expected exactly once across piles, got ${count}`
    );
  }
}

export function assertTurnOwnership(
  state: GameState,
  events: GameEvent[],
  listLegalIntentsForPlayer: LegalIntentLister,
  context: string
): void {
  const currentPlayer = state.currentPlayer;
  if (!currentPlayer) return;

  for (const player of state.players) {
    if (player.id === currentPlayer) continue;
    const intents = listLegalIntentsForPlayer(state, events, player.id);
    const disallowed = intents.filter(
      (intent) => !isGloballyAllowedAction(intent)
    );
    assert.equal(
      disallowed.length,
      0,
      `[integration] ${context}: non-turn player '${player.id}' has playable intents while currentPlayer='${currentPlayer}'`
    );
  }
}

export function assertTerminalStateContract(
  state: GameState,
  events: GameEvent[],
  listLegalIntentsForPlayer: LegalIntentLister,
  context: string
): void {
  if (!isOver(state)) return;

  assert.equal(
    state.currentPlayer,
    null,
    `[integration] ${context}: game is over but currentPlayer is not null`
  );

  for (const player of state.players) {
    const intents = listLegalIntentsForPlayer(state, events, player.id);
    const disallowed = intents.filter(
      (intent) => !isGloballyAllowedAction(intent)
    );
    assert.equal(
      disallowed.length,
      0,
      `[integration] ${context}: winner is set but player '${player.id}' still has playable intents`
    );
  }
}

function isGloballyAllowedActionId(actionId: string): boolean {
  return OUT_OF_TURN_ACTIONS.has(actionId);
}

export function assertEnabledActionsAreLegal(
  state: GameState,
  events: GameEvent[],
  listLegalIntentsForPlayer: LegalIntentLister,
  context: string
): void {
  const actingPlayers = state.currentPlayer
    ? [state.currentPlayer]
    : state.players.map((player) => player.id);

  const legalIntents: ClientIntent[] = [];
  const legalActionIds = new Set<string>();
  for (const playerId of actingPlayers) {
    const intents = listLegalIntentsForPlayer(state, events, playerId);
    legalIntents.push(...intents);
    for (const intent of intents) {
      if (intent.type === "action") {
        legalActionIds.add(intent.action);
      }
    }
  }

  const visibleActions = filterActionsByLegalIntents(
    state.actions,
    legalIntents
  );
  const enabledActionCells = visibleActions.cells.filter(
    (cell) => cell.enabled
  );

  for (const cell of enabledActionCells) {
    const isAllowed =
      legalActionIds.has(cell.id) || isGloballyAllowedActionId(cell.id);
    assert.ok(
      isAllowed,
      `[integration] ${context}: visible action '${cell.id}' is exposed but not legal for current state`
    );
  }
}

export function assertGlobalStateInvariants(
  state: GameState,
  events: GameEvent[],
  listLegalIntentsForPlayer: LegalIntentLister,
  context: string
): void {
  assertCardConservation(state, context);
  assertEnabledActionsAreLegal(
    state,
    events,
    listLegalIntentsForPlayer,
    context
  );
  assertTurnOwnership(state, events, listLegalIntentsForPlayer, context);
  assertTerminalStateContract(
    state,
    events,
    listLegalIntentsForPlayer,
    context
  );
}
