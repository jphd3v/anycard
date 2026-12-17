import { outcomeOf } from "../../shared/outcome.js";
import type {
  ClientIntent,
  GameState,
  GameView,
  LastAction,
  Pile,
  Player,
  SeatPresence,
} from "../../shared/schemas.js";
import type { EngineEvent } from "../../shared/validation.js";
import { logCount, type EventLog } from "./event-log.js";
import { legalIntentsForPlayer, legalIntentsForView } from "./rule-engine.js";
import { toViewCardId, toViewIntent } from "./view-ids.js";
import { applyLegalActionsToView } from "./util/actions.js";
import { pileRole } from "./pile-role.js";
import { isPileVisibleToPlayer } from "./visibility.js";
import { GAME_PLUGINS } from "./rules/registry.js";
import { findMoveLabel } from "./move-labels.js";
import type { Text } from "../../shared/phrase.js";

/**
 * The Viewer projection turns the authoritative game state into what one
 * viewer may see: a player, a spectator, or a seat's bot. Everything that
 * hides information lives here: per-viewer card ids (piles, rulesState, legal
 * intents and events all go through one translator), face-down cards in
 * other players' piles, redacted animation events and move labels, actions
 * limited to legal ones. It is platform-free; each host
 * supplies the game's log, view salt and metadata.
 */

export type ProjectionInputs = {
  /** The game's event log; its event count is the state version. */
  events: EventLog;
  viewSalt: string;
  /** From the game's metadata: actions are shown to every viewer. */
  showActionsToAll: boolean;
  warn?: (message: string, details: Record<string, unknown>) => void;
};

/**
 * What redacting an event reads of the state right after it: a whole state,
 * or the slice `eventStateSlice` keeps.
 */
export type EventState = Pick<GameState, "piles" | "cards" | "cardVisuals">;

/** Events just applied, with the state right after each when known. */
export type ProjectedChange = {
  events?: EngineEvent[];
  statesAfter?: EventState[];
  lastAction?: LastAction;
};

/**
 * Facts about the table and its people that a view shows but the game state
 * doesn't hold. Hosts without them, and seat projections for bots, omit them.
 */
export type ViewContext = {
  seatOwnerLabel(seatId: string): string | undefined;
  /** Whether a person's seat has them at the table; undefined for bots. */
  seatPresence(seatId: string): SeatPresence | undefined;
  persistenceMetadata?: Record<string, string>;
};

function presenceOf(
  context: ViewContext,
  seatId: string
): { presence?: SeatPresence } {
  const presence = context.seatPresence(seatId);
  return presence ? { presence } : {};
}

const NO_CONTEXT: ViewContext = {
  seatOwnerLabel: () => undefined,
  seatPresence: () => undefined,
};

export type Viewer = {
  /** View key: a seat id, or the public view id (`SPECTATOR_VIEW_ID`). */
  viewerId: string;
  /** The seat this viewer plays, if any. */
  seatId?: string;
  context?: ViewContext;
};

export type ViewerPayload = GameView & { stateVersion: number };

/** A seat's view and its legal intents, both in that seat's card ids. */
export type SeatProjection = {
  view: GameView;
  legalIntents: ClientIntent[];
};

/** Projects one change once, then personalizes it for each viewer. */
export function projectChange(
  state: GameState,
  inputs: ProjectionInputs,
  recent: ProjectedChange = {}
): { forViewer(viewer: Viewer): ViewerPayload } {
  const rawEvents = recent.events ?? [];
  // Redaction uses each event's destination pile as it was right after that
  // event, not at the end of the batch.
  const viewEvents = rawEvents.flatMap((event, index) =>
    event.type === "fatal-error"
      ? []
      : [{ event, stateAfter: recent.statesAfter?.[index] }]
  );
  const fatalErrors = rawEvents.filter((event) => event.type === "fatal-error");
  const stateVersion = logCount(inputs.events);
  const legal = legalIntentsBySeat(state, inputs);

  return {
    forViewer({ viewerId, seatId, context }) {
      const baseView = buildView(state, inputs, viewerId, context);
      const legalIntents =
        seatId !== undefined ? legal.forView(seatId) : undefined;
      const view =
        seatId !== undefined
          ? applyLegalActionsToView(baseView, legalIntents)
          : baseView;

      const lastViewEvents = viewEvents.map(({ event, stateAfter }) =>
        redactEvent(event, stateAfter, inputs.viewSalt, viewerId)
      );
      const lastAction = personalizeLastAction(
        state,
        recent.lastAction,
        viewerId
      );

      return {
        ...view,
        stateVersion,
        ...(legalIntents && legalIntents.length > 0 ? { legalIntents } : {}),
        ...(lastViewEvents.length > 0 ? { lastViewEvents } : {}),
        ...(fatalErrors.length > 0 ? { lastFatalErrors: fatalErrors } : {}),
        ...(lastAction ? { lastAction } : {}),
      } as ViewerPayload;
    },
  };
}

/**
 * What a seat's bot may see and choose from: the seat's own view, with actions
 * limited to its legal intents exactly as they are for a human in the seat.
 */
export function projectSeat(
  state: GameState,
  inputs: ProjectionInputs,
  seatId: string
): SeatProjection {
  const legalIntents = legalIntentsBySeat(state, inputs).forPlayer(seatId);
  const view = applyLegalActionsToView(
    buildView(state, inputs, seatId),
    legalIntents
  );
  return { view, legalIntents };
}

type LegalIntentsBySeat = {
  /** What the seat may play, as its AI chooses from. */
  forPlayer(seatId: string): ClientIntent[];
  /** What the seat's view offers a human (drop targets, buttons). */
  forView(seatId: string): ClientIntent[];
};

/** Legal intents per seat in that seat's card ids, each computed once. */
function legalIntentsBySeat(
  state: GameState,
  { viewSalt, events }: ProjectionInputs
): LegalIntentsBySeat {
  const memo = (
    list: (state: GameState, events: EventLog, seatId: string) => ClientIntent[]
  ) => {
    const bySeat = new Map<string, ClientIntent[]>();
    return (seatId: string) => {
      let intents = bySeat.get(seatId);
      if (!intents) {
        intents = list(state, events, seatId).map((intent) =>
          toViewIntent(intent, viewSalt, seatId)
        );
        bySeat.set(seatId, intents);
      }
      return intents;
    };
  };
  return {
    forPlayer: memo(legalIntentsForPlayer),
    forView: memo(legalIntentsForView),
  };
}

function buildView(
  state: GameState,
  inputs: ProjectionInputs,
  viewerId: string,
  context: ViewContext = NO_CONTEXT
): GameView {
  const { viewSalt } = inputs;
  const toView = (engineCardId: number) =>
    toViewCardId(engineCardId, viewSalt, viewerId);

  const cardVisuals = state.cardVisuals as
    Record<string, { rotationDeg?: number }> | undefined;
  const pileProperties = state.pileProperties;
  const ruleModule = GAME_PLUGINS[state.rulesId]?.ruleModule;
  const seatWords = (
    hook: "deriveSeatStatusForView" | "deriveSeatRoleForView"
  ): Record<string, Text> | undefined => {
    try {
      return ruleModule?.[hook]?.(state, viewerId);
    } catch (error) {
      inputs.warn?.(`[view] ${hook} failed`, {
        rulesId: state.rulesId,
        viewerId,
        error,
      });
      return undefined;
    }
  };
  const seatStatus = seatWords("deriveSeatStatusForView");
  let prompt: Text | null | undefined;
  if (state.currentPlayer === viewerId) {
    try {
      prompt = ruleModule?.deriveTurnPromptForView?.(state, viewerId);
    } catch (error) {
      inputs.warn?.("[view] deriveTurnPromptForView failed", {
        rulesId: state.rulesId,
        viewerId,
        error,
      });
    }
  }
  const seatRole = seatWords("deriveSeatRoleForView");
  let turnSeat: string | null | undefined;
  try {
    turnSeat = ruleModule?.deriveTurnSeatForView?.(state);
  } catch (error) {
    inputs.warn?.("[view] deriveTurnSeatForView failed", {
      rulesId: state.rulesId,
      error,
    });
  }
  let seatCalls: Record<string, Text[]> | undefined;
  try {
    seatCalls = ruleModule?.deriveSeatCallsForView?.(state, viewerId);
  } catch (error) {
    inputs.warn?.("[view] deriveSeatCallsForView failed", {
      rulesId: state.rulesId,
      viewerId,
      error,
    });
  }
  let seatOrder: string[] | null | undefined;
  try {
    seatOrder = ruleModule?.deriveSeatOrderForView?.(state);
  } catch (error) {
    inputs.warn?.("[view] deriveSeatOrderForView failed", {
      rulesId: state.rulesId,
      error,
    });
  }
  // Only an order of exactly the game's seats places them.
  const seatIds = state.players.map((player: Player) => player.id);
  if (
    seatOrder &&
    (seatOrder.length !== seatIds.length ||
      !seatIds.every((id) => seatOrder!.includes(id)))
  ) {
    seatOrder = null;
  }
  const players = state.players.map((player: Player) => ({
    seatId: player.id,
    name: player.name,
    ownerLabel: context.seatOwnerLabel(player.id),
    ...presenceOf(context, player.id),
    bot: player.bot,
    ...(seatStatus?.[player.id] ? { status: seatStatus[player.id] } : {}),
    ...(seatRole?.[player.id] ? { role: seatRole[player.id] } : {}),
    ...(seatCalls?.[player.id]?.length ? { calls: seatCalls[player.id] } : {}),
  }));

  const piles = (Object.values(state.piles) as Pile[]).map((pile) => {
    const visibleToPlayer = isPileVisibleToPlayer(pile, viewerId);
    const cards = pile.cardIds.map((engineCardId: number) => {
      const card = state.cards[engineCardId];
      return {
        id: toView(engineCardId),
        label: visibleToPlayer ? card.label : undefined,
        rank: visibleToPlayer ? card.rank : undefined,
        suit: visibleToPlayer ? card.suit : undefined,
        faceDown: !visibleToPlayer,
        rotationDeg: cardVisuals?.[String(engineCardId)]?.rotationDeg,
      };
    });

    const overrides = pileProperties?.[pile.id];
    return {
      id: pile.id,
      ...(overrides?.label ? { label: overrides.label } : {}),
      ownerId: pile.ownerId,
      role: pileRole(pile),
      ...(pile.team ? { team: pile.team } : {}),
      cards,
      totalCards: pile.cardIds.length,
      layout: overrides?.layout,
      allowReorder: overrides?.allowReorder,
      ...(overrides?.caption ? { caption: overrides.caption } : {}),
      ...(overrides?.unused ? { unused: true } : {}),
    };
  });

  let scoreboards = state.scoreboards;
  try {
    const derived = ruleModule?.deriveScoreboardsForView?.(state, viewerId);
    if (derived) scoreboards = derived;
  } catch (error) {
    inputs.warn?.("[view] deriveScoreboardsForView failed", {
      rulesId: state.rulesId,
      viewerId,
      error,
    });
  }

  let rulesState = state.rulesState;
  try {
    rulesState = rulesStateForViewer(state, toView);
  } catch (error) {
    inputs.warn?.("[view] Failed to map rulesState card ids", {
      viewerId,
      error,
    });
  }

  // Actions are shown to the current player; games opt into showing them to
  // everyone (e.g. a bidding table) with showActionsToAll.
  const showActions =
    inputs.showActionsToAll || viewerId === state.currentPlayer;
  const visibleActions = showActions
    ? state.actions
    : { rows: 0, cols: 0, cells: [] };

  const metadata: Record<string, string> = {
    viewerId,
    ...context.persistenceMetadata,
  };
  if (typeof state.seed === "string") metadata.seed = state.seed;

  return {
    gameId: state.gameId,
    rulesId: state.rulesId,
    gameName: state.gameName,
    piles,
    winner: state.winner,
    outcome: outcomeOf(state),
    currentPlayer: state.currentPlayer,
    currentSeatId: state.players.some((player) => player.id === turnSeat)
      ? turnSeat
      : state.currentPlayer,
    actions: visibleActions,
    rulesState,
    scoreboards,
    seats: players,
    ...(seatOrder ? { seatOrder } : {}),
    ...(prompt ? { prompt } : {}),
    metadata,
  };
}

/**
 * Rule modules keep card ids in rulesState under conventional key names
 * (`…cardId`, `…card`, `…cards`, `…cardIds`, `cardId_<n>` keys); every one of
 * them is an engine id that would reveal the card, so each is translated.
 */
function rulesStateForViewer(
  state: GameState,
  toView: (engineCardId: number) => number
): GameState["rulesState"] {
  const mapCardId = (engineCardId: number) =>
    state.cards[engineCardId] ? toView(engineCardId) : engineCardId;

  const isSingleCardId = (key: string, value: unknown): value is number => {
    if (typeof value !== "number") return false;
    const lower = key.toLowerCase();
    return (
      lower.includes("cardid") ||
      lower.endsWith("card") ||
      lower.endsWith("cards")
    );
  };
  const isCardIdArray = (key: string, value: unknown): value is number[] => {
    if (!Array.isArray(value)) return false;
    const lower = key.toLowerCase();
    return (
      lower.includes("cardid") ||
      lower.endsWith("cardids") ||
      lower.endsWith("cards")
    );
  };
  const mapKey = (key: string): string =>
    key.includes("cardId_")
      ? key.replace(/cardId_(\d+)/g, (match, rawId) => {
          const cardId = Number(rawId);
          return Number.isFinite(cardId)
            ? `cardId_${mapCardId(cardId)}`
            : match;
        })
      : key;

  const map = (value: unknown, key?: string): unknown => {
    if (key && isSingleCardId(key, value)) return mapCardId(value);
    if (key && isCardIdArray(key, value)) {
      return value.map((entry) =>
        typeof entry === "number" ? mapCardId(entry) : entry
      );
    }
    if (Array.isArray(value)) return value.map((entry) => map(entry));
    if (value && typeof value === "object") {
      const next: Record<string, unknown> = {};
      for (const [childKey, childValue] of Object.entries(value)) {
        next[mapKey(childKey)] = map(childValue, childKey);
      }
      return next;
    }
    return value;
  };
  return map(state.rulesState) as GameState["rulesState"];
}

function redactEvent(
  event: EngineEvent,
  eventState: EventState | undefined,
  viewSalt: string,
  viewerId: string
): EngineEvent {
  if (event.type === "move-cards") {
    const toPile = eventState?.piles[event.toPileId];
    const pileVisible =
      eventState && toPile ? isPileVisibleToPlayer(toPile, viewerId) : false;
    const cardViews = eventState
      ? event.cardIds.flatMap((id) => {
          const card = eventState.cards[id];
          if (!card) return [];
          return [
            {
              id: toViewCardId(id, viewSalt, viewerId),
              label: pileVisible ? card.label : undefined,
              rank: pileVisible ? card.rank : undefined,
              suit: pileVisible ? card.suit : undefined,
              faceDown: !pileVisible,
              rotationDeg: eventState.cardVisuals?.[id]?.rotationDeg,
            },
          ];
        })
      : [];

    const toView = (id: number) => toViewCardId(id, viewSalt, viewerId);
    const [firstCardId, ...restCardIds] = event.cardIds;
    return {
      ...event,
      cardIds: [toView(firstCardId), ...restCardIds.map(toView)],
      ...(cardViews.length > 0 ? { cardViews } : {}),
    };
  }

  if (event.type === "set-card-visuals") {
    const visuals: Record<string, { rotationDeg?: number }> = {};
    for (const [engineIdKey, visual] of Object.entries(event.visuals)) {
      const engineId = Number(engineIdKey);
      if (!Number.isInteger(engineId)) continue;
      visuals[String(toViewCardId(engineId, viewSalt, viewerId))] = visual;
    }
    return { ...event, visuals };
  }

  return event;
}

/**
 * The part of `stateAfter` that redacting `event` reads, for hosts that keep
 * recent events to project later without keeping whole states.
 */
export function eventStateSlice(
  event: EngineEvent,
  stateAfter: GameState
): EventState {
  if (event.type !== "move-cards") return { piles: {}, cards: {} };
  const pile = stateAfter.piles[event.toPileId];
  const cards: GameState["cards"] = {};
  const cardVisuals: NonNullable<GameState["cardVisuals"]> = {};
  for (const id of event.cardIds) {
    const card = stateAfter.cards[id];
    if (card) cards[id] = card;
    const visual = stateAfter.cardVisuals?.[id];
    if (visual) cardVisuals[id] = visual;
  }
  return {
    piles: pile ? { [event.toPileId]: { ...pile, cardIds: [] } } : {},
    cards,
    ...(Object.keys(cardVisuals).length > 0 ? { cardVisuals } : {}),
  };
}

function personalizeLastAction(
  state: GameState,
  lastAction: LastAction | undefined,
  viewerId: string
): LastAction | undefined {
  if (
    !lastAction ||
    lastAction.action !== "move" ||
    lastAction.cardId === undefined
  ) {
    return lastAction;
  }
  return {
    id: lastAction.id,
    playerId: lastAction.playerId,
    action: lastAction.action,
    label: findMoveLabel(
      state,
      {
        type: "move",
        cardId: lastAction.cardId,
        fromPileId: lastAction.fromPileId || "",
        toPileId: lastAction.toPileId || "",
        gameId: state.gameId,
        playerId: lastAction.playerId,
      },
      viewerId
    ),
  };
}
