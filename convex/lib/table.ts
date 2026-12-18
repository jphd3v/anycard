import "./engine.js";
import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type {
  ClientIntent,
  GameEvent,
  GameState,
  LastAction,
} from "../../shared/schemas.js";
import type { EngineEvent } from "../../shared/validation.js";
import { isOver } from "../../shared/outcome.js";
import { describeLifecycle } from "../../shared/lifecycle.js";
import { phrase, type Text } from "../../shared/phrase.js";
import type { Rejection } from "../../shared/online-table.js";
import { runIntentStep } from "../../backend/src/intent-step.js";
import { trimLogTail, type LogWindow } from "../../backend/src/event-log.js";
import { applyEvent } from "../../backend/src/event-application.js";
import {
  countTurns,
  startingTurn,
  type TurnCount,
} from "../../backend/src/state.js";
import { loadAndValidateGameConfig } from "../../backend/src/game-config.js";
import {
  eventStateSlice,
  type EventState,
} from "../../backend/src/view-projection.js";
import { findTurnDeadlock } from "../../backend/src/deadlock-detection.js";
import { describeLastAction } from "../../backend/src/move-labels.js";
import { toEngineIntent } from "../../backend/src/view-ids.js";
import { refuseBotChange } from "../../backend/src/session/table-rules.js";
import { membersHere } from "./presence";

/** Bots wait at least this long per move so people can follow the table. */
export const BOT_DELAY_MS = 300;

/** How long a turn waits for a person who is away before a bot plays it. */
export const AWAY_TURN_MS = 60_000;

/** Change batches a view keeps, so a client that skipped versions still animates. */
export const RECENT_BATCHES = 8;

/** One change to a game: its events and what redacting them needs. */
export type ChangeBatch = {
  /** The state version right after the batch. */
  version: number;
  events: EngineEvent[];
  /** Each event's `eventStateSlice`, in order. */
  states: EventState[];
  lastAction?: LastAction;
};

/** A game's hot document, decoded, while a mutation works on it. */
export type Table = {
  game: Doc<"games">;
  state: GameState;
  log: LogWindow;
  turn: TurnCount;
  recent: ChangeBatch[];
  seats: Doc<"games">["seats"];
  /** Moves accepted in this mutation, written with the table. */
  moves: { intent: ClientIntent; turnNumber: number }[];
  /** Set when the game restarted from its deal: the moves it kept. */
  restartedWith?: number;
  /** A message for everyone at the table, saved with this change. */
  notice?: Text;
};

export function readTable(game: Doc<"games">): Table {
  return {
    game,
    state: JSON.parse(game.stateJson) as GameState,
    log: {
      count: game.version,
      tail: JSON.parse(game.tailJson) as GameEvent[],
    },
    turn: JSON.parse(game.turnJson) as TurnCount,
    recent: JSON.parse(game.recentJson) as ChangeBatch[],
    seats: game.seats,
    moves: [],
  };
}

export async function loadTable(
  ctx: MutationCtx,
  gameId: string
): Promise<Table> {
  const id = ctx.db.normalizeId("games", gameId);
  const game = id ? await ctx.db.get(id) : null;
  if (!game) {
    throw new ConvexError({
      code: "game-not-found",
      message: "This game can no longer be found.",
    });
  }
  return readTable(game);
}

/** Why an intent was not applied, in the shape clients report it. */

function record(table: Table, applied: GameEvent[], batch: ChangeBatch): void {
  table.log = {
    count: table.log.count + applied.length,
    tail: trimLogTail([...table.log.tail, ...applied]),
  };
  table.turn = countTurns(table.turn, applied);
  table.recent = [...table.recent, batch].slice(-RECENT_BATCHES);
}

/**
 * Runs one intent in view card ids, as the seat `intent.playerId` sees them,
 * through the rules and onto `table`. Nothing is written until `saveTable`.
 */
export async function applyIntent(
  table: Table,
  intent: ClientIntent
): Promise<Rejection | null> {
  const engineIntent = toEngineIntent(table.state, intent, table.game.viewSalt);
  if (!engineIntent) return { kind: "invalid", reason: "Unknown card" };
  return applyEngineIntent(table, intent, engineIntent);
}

/** Like `applyIntent`, for an intent already in engine card ids. */
export async function applyEngineIntent(
  table: Table,
  intent: ClientIntent,
  engineIntent: ClientIntent
): Promise<Rejection | null> {
  const before = table.state;
  const turnNumber = table.turn.turnNumber;
  const step = await runIntentStep(before, table.log, engineIntent, {
    eventId: (index) => table.log.count + index + 1,
  });
  if (!step.ok) {
    return step.kind === "invalid"
      ? { kind: "invalid", reason: step.reason }
      : { kind: "engine", message: step.message };
  }
  const applied = step.applied.map((entry) => entry.event);
  table.state = step.applied.at(-1)?.stateAfter ?? before;
  record(table, applied, {
    version: table.log.count + applied.length,
    events: step.applied.map((entry) => entry.engineEvent),
    states: step.applied.map((entry) =>
      eventStateSlice(entry.engineEvent, entry.stateAfter)
    ),
    lastAction: describeLastAction(
      before,
      intent,
      engineIntent,
      Math.random().toString(36).substring(2, 11)
    ),
  });
  table.moves.push({ intent: engineIntent, turnNumber });
  return null;
}

/** The game's moves in order, in engine card ids. */
export async function movesOf(
  ctx: MutationCtx,
  gameId: Id<"games">
): Promise<Doc<"moves">[]> {
  return await ctx.db
    .query("moves")
    .withIndex("by_game_seq", (q) => q.eq("gameId", gameId))
    .collect();
}

/**
 * Starts the game again from its deal, from `seed` (the game's own by
 * default), and replays `moves` onto it. Who runs each seat is kept. The
 * deal is the same for the same seed: the shuffle orders the cards first.
 * Returns the first move the rules refuse, with nothing replayed after it.
 */
export async function restartTable(
  table: Table,
  moves: ClientIntent[],
  seed = table.game.seed
): Promise<{ refused: Rejection; at: number } | null> {
  const bots = new Map(
    table.state.players.map((player) => [player.id, player.bot])
  );
  const dealt = loadAndValidateGameConfig(table.game.rulesId, seed);
  const initial: GameState = {
    ...dealt,
    gameId: table.state.gameId,
    players: dealt.players.map((player) => ({
      ...player,
      bot: bots.get(player.id) ?? player.bot,
    })),
  };
  table.state = initial;
  table.log = { count: 0, tail: [] };
  table.turn = startingTurn(initial);
  table.moves = [];
  let result: { refused: Rejection; at: number } | null = null;
  for (const [index, move] of moves.entries()) {
    const refused = await applyEngineIntent(table, move, move);
    if (refused) {
      result = { refused, at: index };
      break;
    }
  }
  // The kept moves are already stored; viewers see the result, not a replay.
  table.restartedWith = table.moves.length;
  table.moves = [];
  table.recent = [];
  return result;
}

/** Records an unrecoverable problem in the log; viewers see it at once. */
export function recordFatalError(
  table: Table,
  message: string,
  source: "ai" | "rules" | "engine"
): void {
  const event: GameEvent = {
    id: table.log.count + 1,
    gameId: table.state.gameId,
    playerId: null,
    type: "fatal-error",
    message,
    source,
  };
  table.state = applyEvent(table.state, event);
  record(table, [event], {
    version: table.log.count + 1,
    events: [{ type: "fatal-error", message, source }],
    states: [{ piles: {}, cards: {} }],
  });
}

/** Sets who runs a seat; the log is untouched. */
export function setSeatBot(table: Table, seatId: string, bot: boolean): void {
  table.state = {
    ...table.state,
    players: table.state.players.map((player) =>
      player.id === seatId ? { ...player, bot } : player
    ),
  };
}

function phaseOf(state: GameState): Doc<"games">["phase"] {
  if (isOver(state)) return "finished";
  return describeLifecycle(state).awaitingStart ? "open" : "playing";
}

/** The game as Home lists it: the `tables` row, without its keys. */
function summaryOf(table: Table) {
  const { state } = table;
  const phase = phaseOf(state);
  const seats = state.players.map((player) => {
    const holder = table.seats.find((s) => s.seatId === player.id)?.name;
    return {
      seatId: player.id,
      name: player.name ?? player.id,
      ...(holder ? { holder } : {}),
      isBot: player.bot,
    };
  });
  return {
    rulesId: state.rulesId,
    gameName: state.gameName,
    phase,
    currentPlayer: phase === "playing" ? state.currentPlayer : null,
    seats,
    open:
      phase !== "finished" &&
      seats.some((seat) => seat.holder) &&
      seats.some((seat) => !seat.isBot && !seat.holder),
  };
}

/** The seat a bot should move for now, if any. */
export function botToMove(state: GameState): string | null {
  if (isOver(state) || describeLifecycle(state).awaitingStart) return null;
  const seat = state.players.find(
    (player) => player.id === state.currentPlayer
  );
  return seat?.bot ? seat.id : null;
}

/**
 * The seat to move, if a person plays it and they are not at the table
 * (`here` holds who is). A table keeps one seat for a person; that one waits.
 */
export function awaySeatToMove(
  table: Pick<Table, "state" | "seats">,
  here: Set<Id<"members">>
): string | null {
  const { state } = table;
  if (isOver(state) || describeLifecycle(state).awaitingStart) return null;
  const seat = state.players.find(
    (player) => player.id === state.currentPlayer
  );
  if (!seat || seat.bot) return null;
  const holder = table.seats.find((s) => s.seatId === seat.id)?.memberId;
  if (holder && here.has(holder)) return null;
  if (refuseBotChange(state, { seatId: seat.id, bot: true, occupied: false })) {
    return null;
  }
  return seat.id;
}

/**
 * Writes the table back in one patch, after the turn-deadlock self-check, and
 * schedules the next bot turn, or the check on a person who is away. Every change to a game ends here.
 */
export async function saveTable(ctx: MutationCtx, table: Table): Promise<void> {
  const { game } = table;
  const restarted = table.restartedWith !== undefined;
  let deadlockVersion = restarted ? undefined : game.deadlockVersion;
  const lastBatch = table.recent.at(-1);
  const justFailed =
    lastBatch?.version === table.log.count &&
    lastBatch.events.some((event) => event.type === "fatal-error");
  if (!justFailed && deadlockVersion !== table.log.count) {
    const message = findTurnDeadlock(table.state, table.log);
    if (message) {
      recordFatalError(table, message, "engine");
      deadlockVersion = table.log.count;
    }
  }

  const now = Date.now();
  const phase = phaseOf(table.state);
  const revision = game.revision + 1;
  const baseMoveCount = table.restartedWith ?? game.moveCount;
  if (restarted) {
    const dropped = await ctx.db
      .query("moves")
      .withIndex("by_game_seq", (q) =>
        q.eq("gameId", game._id).gte("seq", baseMoveCount)
      )
      .collect();
    for (const move of dropped) await ctx.db.delete(move._id);
  }
  const summaryJson = JSON.stringify(summaryOf(table));
  if (summaryJson !== game.summaryJson) {
    const row = { ...summaryOf(table), updatedAt: now };
    const existing = await ctx.db
      .query("tables")
      .withIndex("by_game", (q) => q.eq("gameId", game._id))
      .unique();
    if (existing) await ctx.db.patch(existing._id, row);
    else await ctx.db.insert("tables", { gameId: game._id, ...row });
  }
  await ctx.db.patch(game._id, {
    summaryJson,
    phase,
    seed: table.state.seed ?? game.seed,
    version: table.log.count,
    revision,
    moveCount: baseMoveCount + table.moves.length,
    stateJson: JSON.stringify(table.state),
    tailJson: JSON.stringify(table.log.tail),
    turnJson: JSON.stringify(table.turn),
    recentJson: JSON.stringify(table.recent),
    seats: table.seats,
    updatedAt: now,
    deadlockVersion,
    ...(restarted ? { restarts: (game.restarts ?? 0) + 1 } : {}),
    ...(table.notice
      ? { notice: { revision, json: JSON.stringify(table.notice) } }
      : {}),
    finishedAt:
      phase !== "finished"
        ? undefined
        : restarted
          ? now
          : (game.finishedAt ?? now),
  });
  for (const [index, move] of table.moves.entries()) {
    await ctx.db.insert("moves", {
      gameId: game._id,
      seq: baseMoveCount + index,
      intentJson: JSON.stringify(move.intent),
      turnNumber: move.turnNumber,
      at: now,
    });
  }
  if (botToMove(table.state)) {
    await ctx.scheduler.runAfter(BOT_DELAY_MS, internal.bots.play, {
      gameId: game._id,
      revision,
    });
  } else if (awaySeatToMove(table, await membersHere(ctx, game._id))) {
    await ctx.scheduler.runAfter(AWAY_TURN_MS, internal.turns.awayCheck, {
      gameId: game._id,
      revision,
    });
  }
}

/** The seat a member holds in this game, if any. */
export function seatOf(
  table: Pick<Table, "seats">,
  memberId: Id<"members">
): string | undefined {
  return table.seats.find((seat) => seat.memberId === memberId)?.seatId;
}

export const GAME_GONE = phrase("This game can no longer be found.");
