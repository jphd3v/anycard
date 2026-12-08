import { test } from "node:test";
import assert from "node:assert/strict";
import type { LastAction } from "../shared/schemas.js";
import type { EngineEvent } from "../shared/validation.js";
import "../backend/src/game-data-fs.js";

// Configuration is read on import: identity and autosave off.
process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const state = await import("../backend/src/state.js");
const pipeline = await import("../backend/src/session/intent-pipeline.js");
const sessionNotifier = await import("../backend/src/session/notifier.js");
const tables = await import("../backend/src/session/tables.js");
const { projectSeat } = await import("../backend/src/view-projection.js");
const { projectionInputs } =
  await import("../backend/src/projection-inputs.js");
const policy = await import("../backend/src/ai/ai-policy.js");
const { runAiTurn } = await import("../backend/src/ai/ai-turn.js");
const { GAME_PLUGINS } = await import("../backend/src/rules/registry.js");

type Notice =
  | {
      kind: "state";
      gameId: string;
      events?: EngineEvent[];
      lastAction?: LastAction;
    }
  | { kind: "status"; gameId: string | null; message: string; tone: string };

const notices: Notice[] = [];
sessionNotifier.setSessionNotifier({
  stateChanged: (gameId, { events, lastAction } = {}) =>
    notices.push({ kind: "state", gameId, events, lastAction }),
  gameRestarted: () => {},
  engineWarning: () => {},
  workFailed: () => {},
  status: (gameId, message, tone) =>
    notices.push({ kind: "status", gameId, message, tone }),
});

async function startedGame(): Promise<{ gameId: string; current: string }> {
  const created = tables.createTable("crazy-eights", "AI-DECISION");
  assert.ok(created.ok);
  const gameId = created.gameId;
  const outcome = await pipeline.submitIntent({
    type: "action",
    gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(outcome.ok, "start-game is accepted");
  const current = state.projectState(gameId)?.currentPlayer;
  assert.ok(current);
  return { gameId, current };
}

async function policyInput() {
  const { gameId, current } = await startedGame();
  const game = state.projectState(gameId);
  assert.ok(game);
  const seat = projectSeat(game, projectionInputs(game), current);
  const { view } = seat;
  const { candidates } = policy.getAiDecisionContext(seat);
  assert.ok(candidates.length > 1, "the bot has a choice to make");
  return {
    gameId,
    rulesId: game.rulesId,
    playerId: current,
    view,
    candidates,
    turnNumber: 1,
  };
}

function ports() {
  return { ports: { status: () => {} } };
}

test("backend AI plays the first candidate that is not a pass", async () => {
  const input = await policyInput();
  const pass = {
    id: "c-pass",
    intent: {
      type: "action" as const,
      gameId: input.gameId,
      playerId: input.playerId,
      action: "pass",
    },
  };

  const chosen = policy.chooseAiIntent(
    { ...input, candidates: [pass, ...input.candidates] },
    ports().ports
  );

  assert.deepEqual(chosen, input.candidates[0].intent);
  assert.deepEqual(
    policy.chooseAiIntent({ ...input, candidates: [pass] }, ports().ports),
    pass.intent,
    "a pass is played when it is the only move"
  );
});

test("a single candidate is played and announced only when the game asks", async () => {
  const input = await policyInput();
  const onlyCandidate = input.candidates[1];
  const seen: unknown[] = [];
  GAME_PLUGINS["fake-announcer"] = {
    id: "fake-announcer",
    ruleModule: {
      validate: () => ({ valid: true, engineEvents: [] }),
      listLegalIntentsForPlayer: () => [],
    },
    aiSupport: {
      announceOnlyMove: (rulesState, intent) => {
        seen.push({ rulesState, intent });
        return seen.length === 1 ? "Forced move." : null;
      },
    },
  };
  const statuses: unknown[][] = [];
  const decision = {
    ...ports().ports,
    status: (...args: unknown[]) => statuses.push(args),
  };
  const singleInput = {
    ...input,
    rulesId: "fake-announcer",
    candidates: [onlyCandidate],
  };

  try {
    const announced = policy.chooseAiIntent(singleInput, decision);
    const silent = policy.chooseAiIntent(singleInput, decision);

    assert.deepEqual(announced, onlyCandidate.intent);
    assert.deepEqual(silent, onlyCandidate.intent);
    assert.deepEqual(seen, [
      { rulesState: input.view.rulesState, intent: onlyCandidate.intent },
      { rulesState: input.view.rulesState, intent: onlyCandidate.intent },
    ]);
    assert.deepEqual(statuses, [["Forced move.", "info", "engine"]]);
  } finally {
    delete GAME_PLUGINS["fake-announcer"];
  }
});

/** Runs one backend AI turn for the current seat, then hands the seat back. */
async function runBackendTurn(
  scripted: Parameters<typeof runAiTurn>[2]
): Promise<{ gameId: string; current: string }> {
  const { gameId, current } = await startedGame();
  // Let the scheduler see start-game while the seat is still human.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(state.setSeatBot(gameId, current, true));
  notices.length = 0;
  await runAiTurn(gameId, current, scripted);
  state.setSeatBot(gameId, current, false);
  return { gameId, current };
}

test("an AI turn submits the policy's intent and reports through the notifier", async () => {
  const { gameId, current } = await runBackendTurn(async (input, report) => {
    report.status("Thinking hard.", "info", "ai");
    return input.candidates[0].intent;
  });

  assert.ok(
    notices.some(
      (n) =>
        n.kind === "status" &&
        n.gameId === gameId &&
        n.message === "Thinking hard."
    )
  );
  assert.ok(
    notices.some(
      (n) =>
        n.kind === "state" &&
        n.gameId === gameId &&
        n.lastAction?.playerId === current
    ),
    "the move reached viewers"
  );
});

const fatalErrors = (gameId: string) =>
  state.getEvents(gameId).filter((event) => event.type === "fatal-error");

const lastMove = (gameId: string, current: string) =>
  notices.some(
    (n) =>
      n.kind === "state" &&
      n.gameId === gameId &&
      n.lastAction?.playerId === current
  );

test("a failed AI policy falls back to the seat's first candidate", async () => {
  const { gameId, current } = await runBackendTurn(async () => {
    throw new Error("No move chosen.");
  });

  assert.deepEqual(fatalErrors(gameId), []);
  assert.ok(lastMove(gameId, current), "a move was played for the seat");
});

test("a refused AI move falls back to the seat's next candidate", async () => {
  const { gameId, current } = await runBackendTurn(async (input) => ({
    type: "action",
    gameId: input.gameId,
    playerId: input.playerId,
    action: "no-such-action",
  }));

  assert.deepEqual(fatalErrors(gameId), []);
  assert.ok(lastMove(gameId, current), "a move was played for the seat");
});

test("an AI seat whose rules throw while listing moves gets a fatal error", async () => {
  const { gameId, current } = await startedGame();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(state.setSeatBot(gameId, current, true));
  const module = GAME_PLUGINS["crazy-eights"].ruleModule;
  const list = module.listLegalIntentsForPlayer;
  module.listLegalIntentsForPlayer = () => {
    throw new Error("broken list");
  };
  try {
    await runAiTurn(
      gameId,
      current,
      async (input) => input.candidates[0].intent,
      0
    );
  } finally {
    module.listLegalIntentsForPlayer = list;
    state.setSeatBot(gameId, current, false);
  }
  assert.equal(fatalErrors(gameId).length, 1);
});
