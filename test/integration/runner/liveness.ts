import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isOver } from "../../../shared/outcome.js";
import { describeLifecycle } from "../../../shared/lifecycle.js";
import { english } from "../../../shared/phrase.js";
import type {
  ClientIntent,
  GameEvent,
  GameState,
} from "../../../shared/schemas.js";
import { loadAndValidateGameConfig } from "../../../backend/src/game-config.js";
import { legalIntentsForView } from "../../../backend/src/rule-engine.js";
import {
  createRandom,
  stringToSeed,
} from "../../../backend/src/util/random.js";
import { legalIntentsForPlayer, stepIntent } from "./validate.js";
import { GAME_PLUGINS } from "../../../backend/src/rules/registry.js";
import {
  assertEngineEventPayloads,
  assertGlobalStateInvariants,
} from "./invariants.js";
import "../../../backend/src/game-data-fs.js";
import { dealMarker, runBotMatch } from "./bot-completion.js";
import {
  checkHiddenCards,
  checkIllegalIntents,
  checkOfferedIntents,
  checkSaveReplay,
  stateFingerprint,
} from "./step-checks.js";

type LivenessFailure = {
  kind:
    | "no-legal-intents"
    | "current-player-stuck"
    | "no-current-player"
    | "bot-view-mismatch"
    | "loop-detected"
    | "listed-intent-invalid"
    | "offered-intent-invalid"
    | "illegal-intent-accepted"
    | "hidden-card-shown"
    | "replay-differs"
    | "apply-events-failed"
    | "invariant-failed"
    | "no-deal-progress"
    | "turn-without-exit"
    | "move-budget-exhausted";
  step: number;
  message: string;
};

type LivenessRunResult = {
  rulesId: string;
  seed: string;
  variant: number;
  ok: boolean;
  winner: string | null;
  steps: number;
  /** The budget ran out while deals were still being played. */
  unfinished?: boolean;
  failure?: LivenessFailure;
};

/**
 * Games whose matches outlast the default budget while still progressing
 * under random play.
 */
const MAX_MOVES_BY_RULES: Record<string, number> = {
  "gin-rummy": 5000,
  skruuvi: 3000,
};

function parseIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.trunc(value);
}

function summarizeState(state: GameState): string {
  const rulesState =
    state.rulesState && typeof state.rulesState === "object"
      ? (state.rulesState as Record<string, unknown>)
      : {};
  const simpleRulesState = Object.fromEntries(
    Object.entries(rulesState).filter(
      ([, value]) => value === null || typeof value !== "object"
    )
  );
  return JSON.stringify({
    currentPlayer: state.currentPlayer,
    winner: state.winner,
    rulesState: simpleRulesState,
    enabledActions: state.actions.cells
      .filter((cell) => cell.enabled)
      .map((cell) => cell.id),
    piles: Object.fromEntries(
      Object.values(state.piles).map((pile) => [pile.id, pile.cardIds.length])
    ),
  });
}

/** Some rule modules read `bot`, so each seed runs one of three seatings. */
function withAiProfile(state: GameState, variant: number): GameState {
  const profile = variant % 3;
  return {
    ...state,
    players: state.players.map((player, index) => ({
      ...player,
      bot: profile === 2 || (profile === 1 && index !== 0),
    })),
  };
}

/**
 * Who may act now, as the live table sees it: the current player, or anyone
 * while the table waits for start-game. Any other state with no current
 * player would leave bots unscheduled (the scheduler only plays the current
 * player), so it fails.
 */
function actingSeats(state: GameState): string[] | null {
  if (state.currentPlayer) return [state.currentPlayer];
  if (describeLifecycle(state).awaitingStart) {
    return state.players.map((player) => player.id);
  }
  return null;
}

/**
 * Mostly plays a card away from the acting seat, otherwise any candidate.
 * Uniform play wanders where drawing is always allowed (a crazy eights hand
 * can outlast any budget), while the bias still reaches every kind of move.
 */
function pickCandidate(
  state: GameState,
  candidates: ClientIntent[],
  random: () => number
): ClientIntent {
  const shedding = candidates.filter((intent) => {
    if (intent.type !== "move") return false;
    const from = state.piles[intent.fromPileId]?.ownerId;
    const to = state.piles[intent.toPileId]?.ownerId;
    return from != null && from === intent.playerId && to !== from;
  });
  const pool = shedding.length > 0 && random() < 0.7 ? shedding : candidates;
  return pool[Math.floor(random() * pool.length)];
}

function describeIntent(intent: ClientIntent): string {
  if (intent.type === "action") return `${intent.playerId} ${intent.action}`;
  if (intent.type === "move") {
    const cards = intent.cardIds ?? [intent.cardId];
    return `${intent.playerId} ${intent.fromPileId} -> ${intent.toPileId} [${cards.join(",")}]`;
  }
  return JSON.stringify(intent);
}

/** The share of steps at which illegal intents are sent. */
const ILLEGAL_INTENT_SHARE = 0.1;

/** A seat acting this many times in a row triggers the exit search. */
const LONG_TURN = 20;
const EXIT_SEARCH_NODES = 2000;

/**
 * Searches for intents by `seat` that end its turn (another seat to act, a
 * new deal or the end of the game). Random play can wander in a turn that
 * allows rearranging (melds built card by card); the search tells a long turn
 * from one with no way out. It first takes back every card it can (moves into
 * the seat's own piles), which undoes a rearranged turn, then searches breadth
 * first from there. "limit" means the search gave up.
 */
async function findTurnExit(
  start: GameState,
  history: GameEvent[],
  seat: string
): Promise<ClientIntent[] | "none" | "limit"> {
  const startDeal = dealMarker(start);
  let origin = {
    state: start,
    added: [] as GameEvent[],
    path: [] as ClientIntent[],
  };
  for (let taken = 0; taken < 200; taken += 1) {
    const events = [...history, ...origin.added];
    const takeBack = legalIntentsForPlayer(origin.state, events, seat).find(
      (intent) =>
        intent.type === "move" &&
        origin.state.piles[intent.toPileId]?.ownerId === seat &&
        origin.state.piles[intent.fromPileId]?.ownerId !== seat
    );
    if (!takeBack) break;
    const intent = { ...takeBack, gameId: start.gameId } as ClientIntent;
    const stepped = await stepIntent(origin.state, events, intent);
    if (!stepped.valid || stepped.state.currentPlayer !== seat) break;
    origin = {
      state: stepped.state,
      added: [...origin.added, ...stepped.engineEvents],
      path: [...origin.path, intent],
    };
  }
  const queue = [origin];
  const visited = new Set([stateFingerprint(origin.state)]);
  let nodes = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const node = queue[head];
    const events = [...history, ...node.added];
    for (const candidate of legalIntentsForPlayer(node.state, events, seat)) {
      const intent = { ...candidate, gameId: start.gameId } as ClientIntent;
      const stepped = await stepIntent(node.state, events, intent);
      if (!stepped.valid) continue;
      const path = [...node.path, intent];
      const next = stepped.state;
      if (
        isOver(next) ||
        next.currentPlayer !== seat ||
        dealMarker(next) !== startDeal
      ) {
        return path;
      }
      const fingerprint = stateFingerprint(next);
      if (visited.has(fingerprint)) continue;
      visited.add(fingerprint);
      nodes += 1;
      if (nodes > EXIT_SEARCH_NODES) return "limit";
      queue.push({
        state: next,
        added: [...node.added, ...stepped.engineEvents],
        path,
      });
    }
  }
  return "none";
}

async function runSingleVariant(
  rulesId: string,
  variant: number,
  maxMoves: number,
  dealMoves: number,
  repeatLimit: number,
  logEvery: number
): Promise<LivenessRunResult> {
  const seed = `LIVENESS-${rulesId}-${variant}`;
  const random = createRandom(stringToSeed(seed));
  // Its own stream, so sampling doesn't change which moves are played.
  const sampling = createRandom(stringToSeed(`${seed}-offered`));
  const fuzzing = createRandom(stringToSeed(`${seed}-illegal`));
  let state = loadAndValidateGameConfig(rulesId, seed);
  state = withAiProfile(state, variant);
  state = { ...state, gameId: `${rulesId}-liveness-${variant}` };
  const events: GameEvent[] = [];
  const seenStates = new Map<string, number>();
  const recent: string[] = [];
  let lastDeal = dealMarker(state);
  let lastDealStep = 0;
  let plan: ClientIntent[] = [];
  let streakSeat: string | null = null;
  let streak = 0;
  const viewSalt = `salt-${seed}`;
  const moves: ClientIntent[] = [];
  const fingerprints = [stateFingerprint(state)];
  const replayed = async (
    steps: number,
    unfinished: boolean
  ): Promise<LivenessRunResult> => {
    const problem = await checkSaveReplay({
      rulesId,
      seed,
      gameId: state.gameId,
      bots: state.players.filter((p) => p.bot).map((p) => p.id),
      moves,
      fingerprints,
    });
    if (problem) return fail("replay-differs", steps, problem);
    return unfinished
      ? { ...result(true, steps), unfinished: true }
      : result(true, steps);
  };

  const result = (
    ok: boolean,
    steps: number,
    failure?: LivenessFailure
  ): LivenessRunResult => ({
    rulesId,
    seed,
    variant,
    ok,
    winner: state.winner,
    steps,
    failure,
  });
  const fail = (
    kind: LivenessFailure["kind"],
    step: number,
    message: string
  ) => {
    const dumpDir = process.env.LIVENESS_DUMP;
    if (dumpDir) {
      fs.mkdirSync(dumpDir, { recursive: true });
      fs.writeFileSync(
        path.join(dumpDir, `${rulesId}-${variant}.json`),
        JSON.stringify({ state, events })
      );
    }
    return result(false, step, {
      kind,
      step,
      message: `${message} state=${summarizeState(state)}\n  last intents:\n    ${recent.join("\n    ")}`,
    });
  };

  for (let step = 0; step < maxMoves; step += 1) {
    try {
      assertGlobalStateInvariants(
        state,
        events,
        legalIntentsForPlayer,
        `liveness ${rulesId}/${seed}: step ${step}`
      );
    } catch (err) {
      return fail("invariant-failed", step, String(err));
    }

    if (isOver(state)) return replayed(step, false);

    const deal = dealMarker(state);
    if (deal !== lastDeal) {
      lastDeal = deal;
      lastDealStep = step;
    } else if (deal !== null && step - lastDealStep > dealMoves) {
      return fail(
        "no-deal-progress",
        step,
        `no new deal in ${dealMoves} moves`
      );
    }

    const fingerprint = stateFingerprint(state);
    const seenCount = (seenStates.get(fingerprint) ?? 0) + 1;
    seenStates.set(fingerprint, seenCount);
    if (seenCount > repeatLimit) {
      return fail(
        "loop-detected",
        step,
        `state repeated ${seenCount} times (limit ${repeatLimit})`
      );
    }

    if (logEvery > 0 && step % logEvery === 0) {
      console.log(
        `[integration] liveness: ${rulesId} seed=${seed} step=${step} current=${state.currentPlayer ?? "none"}`
      );
    }

    const seats = actingSeats(state);
    if (!seats) {
      return fail(
        "no-current-player",
        step,
        "no current player while the game is neither over nor waiting for start-game"
      );
    }

    let candidates: ClientIntent[];
    try {
      candidates = seats.flatMap((seat) =>
        legalIntentsForPlayer(state, events, seat)
      );
      if (candidates.length === 0) {
        const viewOnly = seats.flatMap((seat) =>
          legalIntentsForView(state, events, seat)
        );
        if (viewOnly.length > 0) {
          return fail(
            "bot-view-mismatch",
            step,
            `${seats.join(",")} has ${viewOnly.length} view intents but no bot intents, so a bot seat could not move`
          );
        }
        const others = state.players
          .filter((player) => !seats.includes(player.id))
          .flatMap((player) => legalIntentsForPlayer(state, events, player.id));
        if (others.length > 0) {
          return fail(
            "current-player-stuck",
            step,
            `current player ${state.currentPlayer} has no legal intents while other players have ${others.length}`
          );
        }
        return fail("no-legal-intents", step, "no seat has a legal intent");
      }
    } catch (err) {
      return fail(
        "invariant-failed",
        step,
        `listing legal intents failed: ${String(err)}`
      );
    }

    if (plan.length === 0 && streak >= LONG_TURN && streakSeat) {
      const exit = await findTurnExit(state, events, streakSeat);
      if (exit === "none") {
        return fail(
          "turn-without-exit",
          step,
          `${streakSeat} has moves left but none of them can ever end the turn`
        );
      }
      if (exit !== "limit") plan = exit;
      streak = 0;
    }
    const offered = await checkOfferedIntents(state, events, seats, sampling);
    if (offered) return fail("offered-intent-invalid", step, offered);
    if (fuzzing() < ILLEGAL_INTENT_SHARE) {
      const accepted = await checkIllegalIntents(state, events, seats, fuzzing);
      if (accepted) return fail("illegal-intent-accepted", step, accepted);
    }

    const chosen = plan.shift() ?? pickCandidate(state, candidates, random);
    const intent = { ...chosen, gameId: state.gameId } as ClientIntent;
    recent.push(describeIntent(intent));
    if (recent.length > 12) recent.shift();

    let stepped;
    try {
      stepped = await stepIntent(state, events, intent);
    } catch (err) {
      return fail(
        "apply-events-failed",
        step,
        `intent step failed: ${String(err)} intent=${JSON.stringify(intent)}`
      );
    }
    if (!stepped.valid) {
      return fail(
        "listed-intent-invalid",
        step,
        `a listed intent was refused (${english(stepped.reason)}) intent=${JSON.stringify(intent)}`
      );
    }

    try {
      assertEngineEventPayloads(
        stepped.engineEvents,
        `liveness ${rulesId}/${seed}: step ${step}`
      );
    } catch (err) {
      return fail("invariant-failed", step, String(err));
    }
    events.push(...stepped.engineEvents);
    const before = state;
    const actor = intent.playerId;
    state = stepped.state;
    moves.push(intent);
    fingerprints.push(stateFingerprint(state));
    const shown = checkHiddenCards(
      before,
      state,
      events,
      stepped.engineEvents,
      stepped.statesAfter,
      intent,
      viewSalt
    );
    if (shown) return fail("hidden-card-shown", step, shown);
    if (state.currentPlayer === actor && actor === streakSeat) {
      streak += 1;
    } else {
      streakSeat = state.currentPlayer === actor ? actor : null;
      streak = streakSeat ? 1 : 0;
    }
  }

  // Random play need not finish a long match (a bridge rubber, a gin match);
  // a match that keeps dealing is alive. The bot sweep plays matches out.
  if (lastDeal !== null) return replayed(maxMoves, true);
  return fail(
    "move-budget-exhausted",
    maxMoves,
    `no terminal state within ${maxMoves} moves`
  );
}

function parseRuleFilterFromArgsAndEnv(): string[] {
  const argRules = process.argv
    .slice(2)
    .map((value) => value.trim())
    .filter(Boolean);
  if (argRules.length > 0) return argRules;

  const envRaw = process.env.LIVENESS_RULES?.trim();
  if (!envRaw) return Object.keys(GAME_PLUGINS).sort();
  return envRaw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .sort();
}

const reproduce = (rulesId: string, variant: number) =>
  `LIVENESS_RULES=${rulesId} LIVENESS_VARIANT_START=${variant} LIVENESS_VARIANTS=1 npm run test:integration:liveness`;

/** Runs the given seeds in this process and prints one line per seed. */
async function runInProcess(
  rulesIds: string[],
  variants: number[]
): Promise<boolean> {
  const explicitMaxMoves = process.env.LIVENESS_MAX_MOVES
    ? Math.max(50, parseIntegerEnv("LIVENESS_MAX_MOVES", 2200))
    : null;
  const repeatLimit = Math.max(2, parseIntegerEnv("LIVENESS_REPEAT_LIMIT", 12));
  const logEvery = Math.max(0, parseIntegerEnv("LIVENESS_LOG_EVERY", 0));
  const dealMoves = Math.max(50, parseIntegerEnv("LIVENESS_DEAL_MOVES", 1500));
  const botPolicy = process.env.LIVENESS_POLICY === "bot";
  if (botPolicy) {
    // The bot's turn code narrates every move; keep the report readable.
    console.log = () => {};
  }
  let ok = true;
  for (const rulesId of rulesIds) {
    if (!GAME_PLUGINS[rulesId]) {
      throw new Error(`[integration] liveness: unknown rulesId '${rulesId}'`);
    }
    for (const variant of variants) {
      const started = Date.now();
      const maxMoves = explicitMaxMoves ?? MAX_MOVES_BY_RULES[rulesId] ?? 2200;
      const run = botPolicy
        ? await runBotMatch(rulesId, `LIVENESS-${rulesId}-${variant}`, maxMoves)
        : await runSingleVariant(
            rulesId,
            variant,
            maxMoves,
            dealMoves,
            repeatLimit,
            logEvery
          );
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (run.ok) {
        console.info(
          `[integration] liveness ok ${rulesId} variant=${variant} steps=${run.steps}${"unfinished" in run && run.unfinished ? " (still dealing)" : ""} ${seconds}s`
        );
      } else {
        ok = false;
        console.error(
          `[integration] liveness FAIL ${rulesId} variant=${variant} step=${run.failure?.step} kind=${run.failure?.kind} ${seconds}s ${run.failure?.message ?? ""}\n  reproduce: ${reproduce(rulesId, variant)}`
        );
      }
    }
  }
  return ok;
}

/**
 * Runs every (game, seed) pair in its own child process, as many at a time as
 * the machine has cores, so the sweep takes about as long as its slowest seed.
 */
async function runInChildren(
  rulesIds: string[],
  variants: number[]
): Promise<boolean> {
  const jobs = rulesIds.flatMap((rulesId) =>
    variants.map((variant) => ({ rulesId, variant }))
  );
  const concurrency = Math.max(
    1,
    parseIntegerEnv("LIVENESS_JOBS", os.availableParallelism())
  );
  let next = 0;
  let failed = 0;
  const runJob = (job: { rulesId: string; variant: number }) =>
    new Promise<void>((resolve) => {
      const child = spawn(
        process.execPath,
        [...process.execArgv, process.argv[1]],
        {
          env: {
            ...process.env,
            LIVENESS_CHILD: "1",
            LIVENESS_RULES: job.rulesId,
            LIVENESS_VARIANT_START: String(job.variant),
            LIVENESS_VARIANTS: "1",
          },
          stdio: "inherit",
        }
      );
      child.on("exit", (code) => {
        if (code !== 0) failed += 1;
        resolve();
      });
    });
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next];
      next += 1;
      await runJob(job);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  console.log(
    `[integration] liveness summary: ${jobs.length - failed}/${jobs.length} runs passed`
  );
  return failed === 0;
}

async function main() {
  const rulesIds = parseRuleFilterFromArgsAndEnv();
  const variantStart = Math.max(
    0,
    parseIntegerEnv("LIVENESS_VARIANT_START", 0)
  );
  const count = Math.max(1, parseIntegerEnv("LIVENESS_VARIANTS", 12));
  const variants = Array.from({ length: count }, (_, i) => variantStart + i);
  const single = rulesIds.length === 1 && variants.length === 1;
  const ok =
    process.env.LIVENESS_CHILD === "1" || single
      ? await runInProcess(rulesIds, variants)
      : await runInChildren(rulesIds, variants);
  if (!ok) process.exitCode = 1;
}

main().catch((err) => {
  const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(`[integration] liveness failed: ${msg}`);
  process.exitCode = 1;
});
