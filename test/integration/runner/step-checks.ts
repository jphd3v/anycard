import type {
  CardView,
  ClientIntent,
  GameEvent,
  GameState,
  GameView,
  LastAction,
} from "../../../shared/schemas.js";
import { english, type Text } from "../../../shared/phrase.js";
import type { EngineEvent } from "../../../shared/validation.js";
import { legalIntentsForView } from "../../../backend/src/rule-engine.js";
import { projectChange } from "../../../backend/src/view-projection.js";
import { isPileVisibleToPlayer } from "../../../backend/src/visibility.js";
import { SPECTATOR_VIEW_ID } from "../../../backend/src/view-ids.js";
import { legalIntentsForPlayer, stepIntent } from "./validate.js";
import { SAVED_GAME_FORMAT, SavedGameSchema } from "../../../shared/schemas.js";
import { closeGame, projectState } from "../../../backend/src/state.js";
import { replayMoves } from "../../../backend/src/session/intent-pipeline.js";
import {
  restoreSavedGame,
  savedGameOf,
  takeBackLastPersonMove,
} from "../../../backend/src/session/saved-games.js";

/**
 * Checks a random or scripted run makes at every step, beyond the global
 * invariants: every intent a seat is offered is accepted, the bot's and the
 * person's lists agree, and no viewer receives a card it may not see.
 * Each returns a message describing the first problem, or null.
 */

// View card ids are hashes offset past this; engine ids are small indexes.
const MIN_VIEW_CARD_ID = 1_000_000;

function describe(intent: ClientIntent): string {
  return JSON.stringify({ ...intent, gameId: undefined });
}

function actionIds(intents: ClientIntent[]): string[] {
  return [
    ...new Set(
      intents.flatMap((intent) =>
        intent.type === "action" ? [intent.action] : []
      )
    ),
  ].sort();
}

/** How many card moves of each list are stepped each step, at random. */
const MOVES_PER_LIST = 4;

/** Every action, and `MOVES_PER_LIST` card moves picked by `random`. */
function sampleOf(intents: ClientIntent[], random: () => number) {
  const moves = intents.filter((intent) => intent.type === "move");
  const picked = [...moves];
  for (let i = picked.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [picked[i], picked[j]] = [picked[j], picked[i]];
  }
  return [
    ...intents.filter((intent) => intent.type !== "move"),
    ...picked.slice(0, MOVES_PER_LIST),
  ];
}

/**
 * Intents the seat's bot list and view list offer go through the engine's
 * intent step, as a live move would: every button, and a sample of card
 * moves (all of them would take minutes in the rummy games, which offer
 * hundreds of melds a step). A seat's two lists may differ (the view offers
 * single cards where the bot gets whole melds), but one may not be empty
 * while the other is not, and they offer the same buttons.
 */
export async function checkOfferedIntents(
  state: GameState,
  events: GameEvent[],
  seats: string[],
  random: () => number
): Promise<string | null> {
  for (const seat of seats) {
    const forBot = legalIntentsForPlayer(state, events, seat);
    const forView = legalIntentsForView(state, events, seat);
    if ((forBot.length === 0) !== (forView.length === 0)) {
      return `${seat}: bot list has ${forBot.length} intents, view list ${forView.length}`;
    }
    const botActions = actionIds(forBot);
    const viewActions = actionIds(forView);
    if (botActions.join(",") !== viewActions.join(",")) {
      return `${seat}: bot actions [${botActions}] differ from view actions [${viewActions}]`;
    }
    const seen = new Set<string>();
    const sample = [...sampleOf(forBot, random), ...sampleOf(forView, random)];
    for (const listed of sample) {
      const key = describe(listed);
      if (seen.has(key)) continue;
      seen.add(key);
      const intent = { ...listed, gameId: state.gameId } as ClientIntent;
      const stepped = await stepIntent(state, events, intent);
      if (!stepped.valid) {
        return `${seat}: offered intent refused (${english(stepped.reason as Text)}) ${key}`;
      }
    }
  }
  return null;
}

function hiddenCardShown(card: CardView): boolean {
  return (
    card.rank !== undefined ||
    card.suit !== undefined ||
    card.label !== undefined
  );
}

function visible(state: GameState, pileId: string, viewerId: string) {
  const pile = state.piles[pileId];
  return pile !== undefined && isPileVisibleToPlayer(pile, viewerId);
}

function engineIdsIn(ids: number[]): number[] {
  return ids.filter((id) => id < MIN_VIEW_CARD_ID);
}

function checkView(
  view: GameView & { lastViewEvents?: unknown[] },
  viewerId: string,
  before: GameState,
  state: GameState,
  statesAfter: GameState[],
  applied: EngineEvent[]
): string | null {
  for (const pile of view.piles) {
    const leaked = engineIdsIn(pile.cards.map((card) => card.id));
    if (leaked.length > 0) return `pile ${pile.id} carries engine ids`;
    const enginePile = state.piles[pile.id];
    if (enginePile && isPileVisibleToPlayer(enginePile, viewerId)) continue;
    if (pile.cards.some(hiddenCardShown)) {
      return `pile ${pile.id} shows a hidden card`;
    }
  }
  const viewEvents = (view.lastViewEvents ?? []) as EngineEvent[];
  const moves = applied.flatMap((event, index) =>
    event.type === "move-cards" ? [{ event, after: statesAfter[index] }] : []
  );
  const viewMoves = viewEvents.filter((event) => event.type === "move-cards");
  for (const [index, viewEvent] of viewMoves.entries()) {
    if (viewEvent.type !== "move-cards") continue;
    if (engineIdsIn(viewEvent.cardIds).length > 0) {
      return `event ${index} carries engine ids`;
    }
    const engine = moves[index];
    const target = engine?.after.piles[engine.event.toPileId];
    const views = (viewEvent as { cardViews?: CardView[] }).cardViews ?? [];
    if (target && !isPileVisibleToPlayer(target, viewerId)) {
      if (views.some(hiddenCardShown)) {
        return `event ${index} shows a card moving into hidden pile ${target.id}`;
      }
    }
  }
  const lastAction = (view as { lastAction?: LastAction }).lastAction;
  if (lastAction?.cardId !== undefined) {
    return `last action carries the engine card id`;
  }
  // A card the viewer couldn't see where it came from, and can't see where
  // it ended, stays unnamed.
  const origin = new Map<number, string>();
  for (const { event } of moves) {
    for (const cardId of event.cardIds) {
      if (!origin.has(cardId)) origin.set(cardId, event.fromPileId);
    }
  }
  const moved = [...origin].flatMap(([cardId, fromPileId]) => {
    const now = Object.values(state.piles).find((pile) =>
      pile.cardIds.includes(cardId)
    );
    const seen =
      visible(before, fromPileId, viewerId) ||
      (now !== undefined && isPileVisibleToPlayer(now, viewerId));
    return seen ? [] : [cardId];
  });
  const label = JSON.stringify(lastAction?.label ?? "");
  for (const cardId of moved) {
    const name = state.cards[cardId]?.label;
    if (name && name.length > 1 && label.includes(name)) {
      return `last action names hidden card ${name} (${cardId}): ${label}`;
    }
  }
  return null;
}

/**
 * What every seat and the spectator would receive after this move, built by
 * the same projection a live table sends: no engine card id, and no rank,
 * suit or label of a card in a pile the viewer may not see, in the piles,
 * the move's events or the move's label.
 */
export function checkHiddenCards(
  before: GameState,
  state: GameState,
  events: GameEvent[],
  applied: EngineEvent[],
  statesAfter: GameState[],
  intent: ClientIntent,
  viewSalt: string
): string | null {
  const lastAction: LastAction = {
    id: "check",
    playerId: intent.playerId,
    action: intent.type === "action" ? intent.action : "move",
    ...(intent.type === "move"
      ? {
          cardId: intent.cardId,
          fromPileId: intent.fromPileId,
          toPileId: intent.toPileId,
        }
      : {}),
  };
  const change = projectChange(
    state,
    { events, viewSalt, showActionsToAll: false },
    { events: applied, statesAfter, lastAction }
  );
  const viewers = [
    ...state.players.map((player) => player.id),
    SPECTATOR_VIEW_ID,
  ];
  for (const viewerId of viewers) {
    // Without a seat the view lists no legal intents, which would cost more
    // than the rest of the check; viewer-projection.test checks their ids.
    const view = change.forViewer({ viewerId });
    const problem = checkView(
      view,
      viewerId,
      before,
      state,
      statesAfter,
      applied
    );
    if (problem) return `viewer ${viewerId}: ${problem}`;
  }
  return null;
}

/** What a step leaves on the table: turn, piles, rules state and winner. */
export function stateFingerprint(state: GameState): string {
  const pileSummary = Object.values(state.piles)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((pile) => `${pile.id}:${pile.cardIds.join(",")}`)
    .join("|");
  return [
    state.currentPlayer ?? "none",
    state.winner ?? "none",
    pileSummary,
    JSON.stringify(state.rulesState ?? null),
  ].join("::");
}

export type PlayedRun = {
  rulesId: string;
  seed: string;
  gameId: string;
  bots: string[];
  moves: ClientIntent[];
  /** The live state's fingerprint before the first move and after each. */
  fingerprints: string[];
};

/** How many moves the take-back check takes back, one at a time. */
const TAKE_BACKS = 3;

/**
 * Saves the run as a device or the server would, restores it through
 * `restoreSavedGame`, and replays it move by move: every step must equal the
 * live game. Then, at a table with no bots, takes back the last moves one by
 * one and plays them again: each take-back lands on the state before that
 * move, and playing the moves again lands where the live game ended.
 */
export async function checkSaveReplay(run: PlayedRun): Promise<string | null> {
  const gameId = `${run.gameId}-replay`;
  const strip = (move: ClientIntent) => ({ ...move, gameId: undefined });
  const save = SavedGameSchema.parse(
    JSON.parse(
      JSON.stringify({
        format: SAVED_GAME_FORMAT,
        gameId,
        rulesId: run.rulesId,
        seed: run.seed,
        bots: run.bots,
        moves: run.moves.map(strip),
        savedAt: new Date(0).toISOString(),
        finished: false,
      })
    )
  );
  const withGame = (move: (typeof save.moves)[number]) =>
    ({ ...move, gameId }) as ClientIntent;
  const at = () => {
    const state = projectState(gameId);
    return state ? stateFingerprint(state) : "missing";
  };
  try {
    await restoreSavedGame({ ...save, moves: [] });
    if (at() !== run.fingerprints[0]) return "restored start differs";
    for (const [index, move] of save.moves.entries()) {
      const result = await replayMoves(gameId, [withGame(move)]);
      if (result.refused !== undefined) {
        return `replay refused move ${index}: ${result.refused}`;
      }
      if (at() !== run.fingerprints[index + 1]) {
        return `replay differs from the live game after move ${index}`;
      }
    }
    const resaved = savedGameOf(gameId);
    if (JSON.stringify(resaved?.moves) !== JSON.stringify(save.moves)) {
      return "the replayed game saves different moves";
    }
    if (run.bots.length > 0) return null;
    const total = save.moves.length;
    const taken = Math.min(TAKE_BACKS, total);
    for (let back = 1; back <= taken; back += 1) {
      if (!(await takeBackLastPersonMove(gameId))) {
        return `take-back ${back} refused`;
      }
      if (at() !== run.fingerprints[total - back]) {
        return `take-back ${back} did not return to the state before move ${total - back}`;
      }
    }
    const again = save.moves.slice(total - taken).map(withGame);
    const result = await replayMoves(gameId, again);
    if (result.refused !== undefined) {
      return `moves taken back were refused when played again: ${result.refused}`;
    }
    if (at() !== run.fingerprints[total]) {
      return "playing the taken-back moves again ended elsewhere";
    }
    return null;
  } finally {
    closeGame(gameId);
  }
}

function pick<T>(items: T[], random: () => number): T | undefined {
  return items.length > 0
    ? items[Math.floor(random() * items.length)]
    : undefined;
}

type MoveIntent = Extract<ClientIntent, { type: "move" }>;

type IllegalIntent = {
  why: string;
  intent: ClientIntent;
  /**
   * Listed moves of the same cards from the same pile. A module may play a
   * card where it belongs whatever pile it was dropped on; landing where one
   * of these lands is no illegal move.
   */
  sameCards?: ClientIntent[];
};

function cardsOf(intent: MoveIntent): string {
  return [...(intent.cardIds ?? [intent.cardId])].sort().join(",");
}

/**
 * Intents no list offers `seat` and no rule allows: a listed move with a
 * card taken from a pile the seat never moves from, a listed move sent to a
 * hidden or another seat's pile it is never offered, the same card twice, a
 * button nobody offered it, and a listed intent sent by a seat that is not
 * to move. Each comes with what makes it illegal, for the failure message.
 */
function illegalIntents(
  state: GameState,
  events: GameEvent[],
  seat: string,
  random: () => number
): IllegalIntent[] {
  const listed = [
    ...legalIntentsForPlayer(state, events, seat),
    ...legalIntentsForView(state, events, seat),
  ];
  const built: IllegalIntent[] = [];
  const moves = listed.filter(
    (intent): intent is MoveIntent => intent.type === "move"
  );
  const move = pick(moves, random);
  if (move) {
    const rest = { ...move, cardId: undefined, cardIds: undefined };
    const sources = new Set(moves.map((intent) => intent.fromPileId));
    const foreign = pick(
      Object.values(state.piles).filter(
        (pile) =>
          !sources.has(pile.id) &&
          pile.id !== move.toPileId &&
          pile.cardIds.length > 0
      ),
      random
    );
    const card = foreign && pick(foreign.cardIds, random);
    if (foreign && card !== undefined) {
      built.push({
        why: `a card from ${foreign.id}, a pile ${seat} is never offered to move from`,
        intent: { ...rest, fromPileId: foreign.id, cardId: card },
      });
    }
    const targets = new Set(
      moves
        .filter((intent) => intent.fromPileId === move.fromPileId)
        .map((intent) => intent.toPileId)
    );
    // Public piles nobody owns are left out: a module may offer one empty
    // meld pile of several and accept any of them.
    const elsewhere = pick(
      Object.values(state.piles).filter(
        (pile) =>
          pile.id !== move.fromPileId &&
          !targets.has(pile.id) &&
          (!isPileVisibleToPlayer(pile, seat) ||
            (pile.ownerId != null && pile.ownerId !== seat))
      ),
      random
    );
    if (elsewhere) {
      built.push({
        why: `${move.fromPileId} to ${elsewhere.id}, a pile ${seat} is never offered to move it to`,
        intent: { ...move, toPileId: elsewhere.id },
        sameCards: moves.filter(
          (intent) =>
            intent.fromPileId === move.fromPileId &&
            cardsOf(intent) === cardsOf(move)
        ),
      });
    }
    const first = move.cardIds?.[0] ?? move.cardId;
    if (first !== undefined) {
      built.push({
        why: "the same card twice",
        intent: { ...rest, cardIds: [first, ...(move.cardIds ?? [first])] },
      });
    }
  }
  const offered = new Set(actionIds(listed));
  const unoffered = state.actions.cells
    .map((cell) => cell.id)
    .filter((id) => id !== "start-game" && !offered.has(id));
  const action = pick([...unoffered, "no-such-action"], random) as string;
  built.push({
    why: `a button ${seat} is not offered`,
    intent: { type: "action", gameId: state.gameId, playerId: seat, action },
  });
  const other = pick(
    state.players.filter((player) => player.id !== seat),
    random
  );
  const intent = pick(listed, random);
  // Any seat may start the game or the next deal, whoever is to move.
  const anySeat = intent?.type === "action" && intent.action === "start-game";
  if (state.currentPlayer === seat && other && intent && !anySeat) {
    const theirs =
      intent.type === "action" &&
      [
        ...legalIntentsForPlayer(state, events, other.id),
        ...legalIntentsForView(state, events, other.id),
      ].some(
        (offer) => offer.type === "action" && offer.action === intent.action
      );
    if (!theirs) {
      built.push({
        why: `${seat}'s intent sent by ${other.id}, who is not to move`,
        intent: { ...intent, playerId: other.id },
      });
    }
  }
  return built.map((entry) => ({
    ...entry,
    intent: { ...entry.intent, gameId: state.gameId } as ClientIntent,
  }));
}

/** The fingerprint the intent leaves, or why the step failed. */
async function landing(
  state: GameState,
  events: GameEvent[],
  intent: ClientIntent
): Promise<{ fingerprint: string } | { refused: true } | { error: string }> {
  try {
    const stepped = await stepIntent(state, events, intent);
    return stepped.valid
      ? { fingerprint: stateFingerprint(stepped.state) }
      : { refused: true };
  } catch (err) {
    return { error: String(err) };
  }
}

/**
 * Sends one acting seat's illegal intents through the engine's intent step:
 * each must be refused and leave the table as it was.
 */
export async function checkIllegalIntents(
  state: GameState,
  events: GameEvent[],
  seats: string[],
  random: () => number
): Promise<string | null> {
  const seat = pick(seats, random);
  if (!seat) return null;
  const before = stateFingerprint(state);
  const built = illegalIntents(state, events, seat, random);
  for (const { why, intent, sameCards = [] } of built) {
    const landed = await landing(state, events, intent);
    if ("error" in landed) {
      return `${seat}: illegal intent accepted by the rules, then failed (${why}) ${describe(intent)}: ${landed.error}`;
    }
    if ("fingerprint" in landed) {
      let legal = false;
      for (const listed of sameCards) {
        const expected = await landing(state, events, {
          ...listed,
          gameId: state.gameId,
        } as ClientIntent);
        legal ||=
          "fingerprint" in expected &&
          expected.fingerprint === landed.fingerprint;
      }
      if (!legal) {
        return `${seat}: illegal intent accepted (${why}) ${describe(intent)}`;
      }
    }
    if (stateFingerprint(state) !== before) {
      return `${seat}: a refused intent changed the table (${why}) ${describe(intent)}`;
    }
  }
  return null;
}
