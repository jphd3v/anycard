import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";
import type { RecentChange } from "../backend/src/session/notifier.js";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { runIntentStep } = await import("../backend/src/intent-step.js");
const { legalIntentsForPlayer } = await import("../backend/src/rule-engine.js");
const { GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const state = await import("../backend/src/state.js");
const { applyEvent } = await import("../backend/src/event-application.js");
const tables = await import("../backend/src/session/tables.js");
const pipeline = await import("../backend/src/session/intent-pipeline.js");
const sessionNotifier = await import("../backend/src/session/notifier.js");
const viewIds = await import("../backend/src/view-ids.js");

const changes: RecentChange[] = [];
const warnings: string[] = [];
sessionNotifier.setSessionNotifier({
  stateChanged: (_gameId, change = {}) => changes.push(change),
  gameRestarted: () => {},
  engineWarning: (_gameId, message) => warnings.push(message),
  workFailed: (_gameId, message) => warnings.push(message),
  status: () => {},
});

async function dealt(rulesId = "crazy-eights"): Promise<GameState> {
  const initial = {
    ...loadAndValidateGameConfig(rulesId, "STEP-1"),
    gameId: "step-1",
  };
  const result = await runIntentStep(
    initial,
    [],
    {
      type: "action",
      gameId: initial.gameId,
      playerId: "P1",
      action: "start-game",
    },
    { eventId: (index) => index + 1 }
  );
  assert.ok(result.ok);
  return result.applied.at(-1)!.stateAfter;
}

function firstMove(game: GameState, playerId: string): ClientIntent {
  const move = legalIntentsForPlayer(game, [], playerId).find(
    (intent) => intent.type === "move"
  );
  assert.ok(move, `${playerId} has a legal move`);
  return move;
}

test("intent step applies pre-validation before the rule module", async () => {
  const game = await dealt();
  const other = game.currentPlayer === "P1" ? "P2" : "P1";
  const result = await runIntentStep(
    game,
    [],
    { ...firstMove(game, game.currentPlayer!), playerId: other },
    { eventId: (index) => index + 1 }
  );
  assert.deepEqual(result, {
    ok: false,
    kind: "invalid",
    reason: { key: "It's not your turn yet." },
  });
});

test("intent step refuses a move naming the same card twice", async () => {
  // Gin rummy's rules accept such a draw; only the engine refuses it.
  const game = await dealt("gin-rummy");
  const move = firstMove(game, game.currentPlayer!);
  assert.equal(move.type, "move");
  const cardId = move.cardId ?? move.cardIds![0];
  const result = await runIntentStep(
    game,
    [],
    { ...move, cardId: undefined, cardIds: [cardId, cardId] },
    { eventId: (index) => index + 1 }
  );
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.kind, "invalid");
});

test("intent step returns each event with the state right after it, leaving its inputs alone", async () => {
  const game = await dealt();
  const before = JSON.stringify(game);
  const intent = firstMove(game, game.currentPlayer!);

  const result = await runIntentStep(game, [], intent, {
    eventId: (index) => 100 + index,
  });

  assert.ok(result.ok);
  assert.equal(JSON.stringify(game), before);
  assert.ok(result.applied.length > 0);
  let folded = game;
  for (const [index, applied] of result.applied.entries()) {
    assert.equal(applied.event.id, 100 + index);
    assert.equal(applied.event.playerId, intent.playerId);
    folded = applyEvent(folded, applied.event);
    assert.deepEqual(applied.stateAfter, folded);
  }
});

test("an engine event that doesn't fit refuses the whole move", async () => {
  const game = await dealt();
  const intent = firstMove(game, game.currentPlayer!);
  const ruleModule = GAME_PLUGINS["crazy-eights"].ruleModule;
  const validate = ruleModule.validate.bind(ruleModule);
  ruleModule.validate = (validationState, submitted) => {
    const result = validate(validationState, submitted);
    return {
      ...result,
      engineEvents: [
        {
          type: "move-cards",
          fromPileId: "deck",
          toPileId: "discard",
          cardIds: [987_654],
        },
        ...result.engineEvents,
      ],
    };
  };
  try {
    const result = await runIntentStep(game, [], intent, {
      eventId: (index) => index + 1,
    });
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.kind, "engine");
    assert.match(
      !result.ok && result.kind === "engine" ? result.message : "",
      /not present/
    );
  } finally {
    ruleModule.validate = validate;
  }
});

test("pipeline commits a move as one change and hands viewers each event's state", async () => {
  const created = tables.createTable("crazy-eights", "STEP-2");
  assert.ok(created.ok);
  const { gameId } = created;
  const started = await pipeline.submitIntent({
    type: "action",
    gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.ok);

  const live = state.projectState(gameId)!;
  const engineMove = firstMove(live, live.currentPlayer!);
  assert.equal(engineMove.type, "move");
  const salt = state.getViewSalt(gameId);
  const seenMove = {
    ...engineMove,
    cardId: viewIds.toViewCardId(engineMove.cardId!, salt, engineMove.playerId),
  };

  let upserts = 0;
  const stop = state.registerPersistenceChangeListener((changedId, kind) => {
    if (changedId === gameId && kind === "upsert") upserts += 1;
  });
  changes.length = 0;
  const outcome = await pipeline.submitIntent(seenMove);
  stop();

  assert.ok(outcome.ok);
  assert.ok(outcome.events.length > 1, "a move emits several events");
  // One commit for the events, one for the executed-intent journal.
  assert.equal(upserts, 2);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].statesAfter?.length, outcome.events.length);
  assert.deepEqual(changes[0].statesAfter?.at(-1), state.projectState(gameId));
});

test("an action the rules offer a seat out of turn is not refused for the turn", async () => {
  const game = await dealt();
  const current = game.currentPlayer!;
  const other = game.players.find((player) => player.id !== current)!.id;
  // The other seat has one card left and has not called it yet.
  const waiting: GameState = {
    ...game,
    rulesState: {
      ...(game.rulesState as Record<string, unknown>),
      lastCardPending: other,
    },
  };
  const call: ClientIntent = {
    type: "action",
    gameId: game.gameId,
    playerId: other,
    action: "call-last-card",
  };
  assert.ok(
    legalIntentsForPlayer(waiting, [], other).some(
      (intent) => intent.type === "action" && intent.action === call.action
    )
  );
  const result = await runIntentStep(waiting, [], call, {
    eventId: (index) => index + 1,
  });
  assert.ok(result.ok, JSON.stringify(result));

  const move = firstMove(game, current);
  const outOfTurn = await runIntentStep(
    game,
    [],
    { ...move, playerId: other },
    {
      eventId: (index) => index + 1,
    }
  );
  assert.equal(outOfTurn.ok, false);
});
