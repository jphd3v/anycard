import { outcomeOf, seatResult } from "../../../shared/outcome.js";
import type { ClientIntent, GameState } from "../../../shared/schemas.js";
import { appendToLog, logCount, type EventLog } from "../event-log.js";
import { runIntentStep } from "../intent-step.js";
import { legalIntentsForPlayer } from "../rule-engine.js";
import { isPileVisibleToPlayer } from "../visibility.js";
import { createRandom, fisherYates, stringToSeed } from "../util/random.js";
import { withoutUndos } from "./undo.js";
import { GAME_PLUGINS } from "../rules/registry.js";

/**
 * A generic bot: it tries each legal intent in worlds consistent with what
 * its seat can see, plays each world forward with random legal moves through
 * the real rules, and keeps the intent with the best average outcome.
 */

export type SimulationBudget = {
  /** Most worlds tried per intent. */
  samples: number;
  /** Most moves a playout makes before the game's standing judges it. */
  playoutMoves: number;
  /**
   * Moves the search may make, playouts included, shared equally by the
   * intents (`planSearch`). The work depends only on the table and the
   * seed, never on how fast the machine runs.
   */
  maxSteps: number;
};

/** Worlds tried per intent, fewer than this only when nothing else fits. */
const MIN_SAMPLES = 4;

/**
 * How many worlds each of `intentCount` intents is tried in and how many
 * moves each playout makes, so every intent gets the same share of
 * `maxSteps`. Playouts are as deep as the share allows with at least
 * `MIN_SAMPLES` worlds; with many intents they shrink to nothing, and each
 * intent is judged by the standing right after it.
 */
export function planSearch(
  budget: SimulationBudget,
  intentCount: number
): { samples: number; depth: number } {
  const share = budget.maxSteps / Math.max(1, intentCount);
  const fewest = Math.min(MIN_SAMPLES, budget.samples);
  const depth = Math.max(
    0,
    Math.min(budget.playoutMoves, Math.floor(share / fewest) - 1)
  );
  const samples = Math.min(budget.samples, Math.floor(share / (1 + depth)));
  return { samples, depth };
}

export type SimulationInput = {
  state: GameState;
  events: EventLog;
  seat: string;
  /** The seat's legal intents, in engine card ids. */
  intents: ClientIntent[];
  seed: string;
  budget: SimulationBudget;
};

export type ScoredIntent = { intent: ClientIntent; score: number };

const UNDECIDED = 0.5;

/**
 * The same table with the cards of every pile `seat` can't see dealt again
 * at random into those piles, keeping each pile's size. `rulesState` reaches
 * every seat already, so the world holds nothing the seat doesn't know.
 */
export function sampleWorld(
  state: GameState,
  seat: string,
  random: () => number
): GameState {
  const hidden = Object.values(state.piles).filter(
    (pile) => !isPileVisibleToPlayer(pile, seat)
  );
  // Sorted first, so the worlds depend on which cards are unseen and never
  // on where they really lie.
  const pool = fisherYates(
    hidden.flatMap((pile) => pile.cardIds).sort((a, b) => a - b),
    random
  );
  const piles = { ...state.piles };
  let next = 0;
  for (const pile of hidden) {
    piles[pile.id] = {
      ...pile,
      cardIds: pool.slice(next, next + pile.cardIds.length),
    };
    next += pile.cardIds.length;
  }
  return { ...state, piles };
}

/**
 * `intent` as it reads in `world`: a card it names in a pile the seat can't
 * see becomes whichever card lies in that place in the world. The seat knows
 * "the top card of the stock", not which card that is.
 */
function inWorld(
  intent: ClientIntent,
  state: GameState,
  world: GameState,
  seat: string
): ClientIntent {
  if (intent.type !== "move") return intent;
  const rename = new Map<number, number>();
  for (const pile of Object.values(state.piles)) {
    if (isPileVisibleToPlayer(pile, seat)) continue;
    const worldIds = world.piles[pile.id].cardIds;
    pile.cardIds.forEach((id, index) => rename.set(id, worldIds[index]));
  }
  const map = (id: number) => rename.get(id) ?? id;
  if (intent.cardIds) return { ...intent, cardIds: intent.cardIds.map(map) };
  if (intent.cardId !== undefined) {
    return { ...intent, cardId: map(intent.cardId) };
  }
  return intent;
}

/** Who may act now and what they may do. */
function nextActor(
  state: GameState,
  events: EventLog
): { seat: string; intents: ClientIntent[] } | null {
  const seats = state.currentPlayer
    ? [state.currentPlayer]
    : state.players.map((player) => player.id);
  for (const seat of seats) {
    const intents = legalIntentsForPlayer(state, events, seat);
    if (intents.length > 0) return { seat, intents };
  }
  return null;
}

async function step(
  state: GameState,
  events: EventLog,
  intent: ClientIntent
): Promise<{ state: GameState; events: EventLog } | null> {
  const result = await runIntentStep(state, events, intent, {
    eventId: (index) => logCount(events) + index + 1,
  });
  if (!result.ok) return null;
  return {
    state: result.applied[result.applied.length - 1]?.stateAfter ?? state,
    events: appendToLog(
      events,
      result.applied.map((applied) => applied.event)
    ),
  };
}

/**
 * A finished game as a win (1), loss (0) or draw for `seat`. A game's
 * winner need not be a seat (a team, or the one loser a game names), so a
 * game that says how seats stand is judged by that: ahead wins.
 */
function outcome(state: GameState, seat: string): number | null {
  const ended = outcomeOf(state);
  if (!ended) return null;
  if (!GAME_PLUGINS[state.rulesId]?.ruleModule.evaluateForSeat) {
    const seats = state.players.map((player) => player.id);
    const result = seatResult(ended, seat, seats);
    return result === "win" ? 1 : result === "tie" ? UNDECIDED : 0;
  }
  const standingNow = standing(state, seat);
  return standingNow > UNDECIDED ? 1 : standingNow < UNDECIDED ? 0 : UNDECIDED;
}

/**
 * An unfinished playout by the game's own reckoning of who is ahead, when
 * it gives one; otherwise a draw.
 */
function standing(state: GameState, seat: string): number {
  const evaluate = GAME_PLUGINS[state.rulesId]?.ruleModule.evaluateForSeat;
  const value = evaluate?.(state, seat);
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : UNDECIDED;
}

async function playout(
  start: { state: GameState; events: EventLog },
  seat: string,
  random: () => number,
  moves: number
): Promise<number> {
  let { state, events } = start;
  for (let move = 0; move < moves; move += 1) {
    const result = outcome(state, seat);
    if (result !== null) return result;
    const actor = nextActor(state, events);
    if (!actor) return standing(state, seat);
    const choices = withoutUndos(
      actor.intents,
      events,
      actor.seat,
      (intent) => intent,
      (pileId) => state.piles[pileId]?.ownerId === actor.seat
    );
    const plausible = GAME_PLUGINS[state.rulesId]?.ruleModule.playoutIntent?.(
      state,
      actor.seat,
      choices,
      random
    );
    const pick =
      plausible && choices.includes(plausible)
        ? plausible
        : choices[Math.floor(random() * choices.length)];
    const next = await step(state, events, pick);
    if (!next) return standing(state, seat);
    ({ state, events } = next);
  }
  return outcome(state, seat) ?? standing(state, seat);
}

/**
 * Scores each of `input.intents` by its average playout outcome for the
 * seat, in the order given. The same input always gives the same scores.
 */
export async function scoreIntents(
  input: SimulationInput
): Promise<ScoredIntent[]> {
  const { state, events, seat, intents, budget } = input;
  const random = createRandom(stringToSeed(input.seed));
  const chosen = GAME_PLUGINS[state.rulesId]?.ruleModule.botIntent?.(
    sampleWorld(state, seat, random),
    seat,
    intents
  );
  if (chosen && intents.includes(chosen)) {
    return intents.map((intent) => ({
      intent,
      score: intent === chosen ? 1 : 0,
    }));
  }
  const { samples, depth } = planSearch(budget, intents.length);
  const totals = intents.map(() => 0);

  for (let sample = 0; sample < samples; sample += 1) {
    // Every intent is tried in the same world, so they compete fairly.
    const world = sampleWorld(state, seat, random);
    for (const [index, intent] of intents.entries()) {
      const after = await step(
        world,
        events,
        inWorld(intent, state, world, seat)
      );
      totals[index] += after
        ? await playout(after, seat, random, depth)
        : UNDECIDED;
    }
  }

  return intents.map((intent, index) => ({
    intent,
    score: samples > 0 ? totals[index] / samples : UNDECIDED,
  }));
}
