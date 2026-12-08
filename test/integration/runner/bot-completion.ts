import { isOver } from "../../../shared/outcome.js";
import { describeLifecycle } from "../../../shared/lifecycle.js";
import * as state from "../../../backend/src/state.js";
import * as tables from "../../../backend/src/session/tables.js";
import { submitIntent } from "../../../backend/src/session/intent-pipeline.js";
import { setSessionNotifier } from "../../../backend/src/session/notifier.js";
import {
  AI_BUDGET,
  runAiTurn,
  type AiTurnPolicy,
} from "../../../backend/src/ai/ai-turn.js";
import { chooseBySimulation } from "../../../backend/src/ai/ai-policy.js";
import { english, type Text } from "../../../shared/phrase.js";
import type { GameEvent } from "../../../shared/schemas.js";

export type BotRunFailure = {
  kind:
    | "fatal-error"
    | "engine-warning"
    | "stalled"
    | "no-current-player"
    | "start-refused"
    | "no-deal-progress"
    | "move-budget-exhausted";
  step: number;
  message: string;
};

export type BotRunResult = {
  ok: boolean;
  steps: number;
  failure?: BotRunFailure;
};

const warnings: string[] = [];
setSessionNotifier({
  stateChanged: () => {},
  gameRestarted: () => {},
  engineWarning: (_gameId, message) => warnings.push(message),
  workFailed: (_gameId, message) => warnings.push(message),
  status: () => {},
});

/**
 * The sweep's search budget: the live policy and turn code with a fraction of
 * the search, so every game's match fits in a verify run. The live budget
 * (`LIVENESS_BOT_BUDGET=live`) plays the matches people meet, slowly.
 */
const SWEEP_BUDGET = { samples: 4, playoutMoves: 40, maxSteps: 40 };
const policy: AiTurnPolicy = (input, report) =>
  chooseBySimulation(
    input,
    report,
    process.env.LIVENESS_BOT_BUDGET === "live" ? AI_BUDGET : SWEEP_BUDGET
  );

/**
 * Which deal of a match the table is in, for games that count deals; null for
 * single-hand games.
 */
export function dealMarker(game: { rulesState?: unknown }): string | null {
  const rulesState =
    game.rulesState && typeof game.rulesState === "object"
      ? (game.rulesState as Record<string, unknown>)
      : {};
  const counters = [
    rulesState.dealNumber,
    rulesState.roundNumber,
    rulesState.handNumber,
  ];
  return counters.every((value) => value === undefined)
    ? null
    : JSON.stringify(counters);
}

/** Bot moves allowed without a new deal. */
const DEAL_MOVES = 600;

/** What a turn did, for a failure's trace. */
function describeTurn(events: GameEvent[]): string {
  return events
    .flatMap((event) =>
      event.type === "move-cards"
        ? [
            `${event.fromPileId} -> ${event.toPileId} [${event.cardIds.join(",")}]`,
          ]
        : []
    )
    .join("; ");
}

const text = (value: Text | string) =>
  typeof value === "string" ? value : english(value);

/**
 * Plays a whole match with every seat a bot, through the same turn code a live
 * table uses (`runAiTurn`: the seat's projection, the simulation policy, the
 * intent pipeline). Start-game and later deals are pressed for the table, as a
 * person at it would. Fails on a fatal error, an engine warning, a bot turn
 * that changes nothing, or a game that does not finish within `maxMoves`.
 */
export async function runBotMatch(
  rulesId: string,
  seed: string,
  maxMoves: number
): Promise<BotRunResult> {
  const created = tables.createTable(rulesId, seed);
  if (!created.ok) throw new Error(created.message);
  const { gameId } = created;
  const initial = state.projectState(gameId)!;
  for (const player of initial.players) {
    state.setSeatBot(gameId, player.id, true);
  }

  const recent: string[] = [];
  let lastDeal = dealMarker(initial);
  let lastDealStep = 0;
  const summary = () => {
    const game = state.projectState(gameId)!;
    const rulesState = (game.rulesState ?? {}) as Record<string, unknown>;
    return JSON.stringify({
      currentPlayer: game.currentPlayer,
      phase: rulesState.phase ?? null,
      dealNumber: rulesState.dealNumber ?? null,
    });
  };
  const fail = (
    kind: BotRunFailure["kind"],
    step: number,
    message: string
  ): BotRunResult => ({
    ok: false,
    steps: step,
    failure: {
      kind,
      step,
      message: `${message} state=${summary()}\n  last turns:\n    ${recent.join("\n    ")}`,
    },
  });

  try {
    for (let step = 0; step < maxMoves; step += 1) {
      const game = state.projectState(gameId)!;
      if (isOver(game)) return { ok: true, steps: step };
      const deal = dealMarker(game);
      if (deal !== lastDeal) {
        lastDeal = deal;
        lastDealStep = step;
      } else if (deal !== null && step - lastDealStep > DEAL_MOVES) {
        return fail(
          "no-deal-progress",
          step,
          `no new deal in ${DEAL_MOVES} bot moves`
        );
      }

      const before = state.getEvents(gameId).length;
      if (describeLifecycle(game).awaitingStart) {
        const outcome = await submitIntent({
          type: "action",
          gameId,
          playerId: game.currentPlayer ?? game.players[0].id,
          action: "start-game",
        });
        if (!outcome.ok) {
          const reason =
            outcome.kind === "invalid" ? outcome.reason : outcome.message;
          return fail("start-refused", step, text(reason));
        }
      } else if (!game.currentPlayer) {
        return fail(
          "no-current-player",
          step,
          "no current player while the game is neither over nor waiting for start-game, so no bot is scheduled"
        );
      } else {
        await runAiTurn(gameId, game.currentPlayer, policy, 0);
      }

      const added = state.getEvents(gameId).slice(before);
      recent.push(`${game.currentPlayer ?? "table"}: ${describeTurn(added)}`);
      if (recent.length > 12) recent.shift();
      const fatal = added.find((event) => event.type === "fatal-error");
      if (fatal) {
        return fail(
          "fatal-error",
          step,
          fatal.type === "fatal-error" ? fatal.message : "fatal error"
        );
      }
      if (warnings.length > 0) {
        return fail("engine-warning", step, warnings.join("; "));
      }
      if (added.length === 0) {
        return fail("stalled", step, "the turn added no events");
      }
    }
    return fail(
      "move-budget-exhausted",
      maxMoves,
      `no terminal state within ${maxMoves} moves`
    );
  } finally {
    tables.closeTable(gameId);
    warnings.length = 0;
  }
}
