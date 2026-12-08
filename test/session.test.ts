import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, LastAction } from "../shared/schemas.js";
import type { EngineEvent } from "../shared/validation.js";
import "../backend/src/game-data-fs.js";

// Session modules read configuration on import; keep identity off.
process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const state = await import("../backend/src/state.js");
const ruleEngine = await import("../backend/src/rule-engine.js");
const viewIds = await import("../backend/src/view-ids.js");
const pipeline = await import("../backend/src/session/intent-pipeline.js");
const sessionNotifier = await import("../backend/src/session/notifier.js");
const projection = await import("../backend/src/session/viewer-projection.js");
const coreProjection = await import("../backend/src/view-projection.js");
const { projectionInputs } =
  await import("../backend/src/projection-inputs.js");
const presence = await import("../backend/src/session/presence.js");
const tables = await import("../backend/src/session/tables.js");
const { createTableHost } =
  await import("../backend/src/session/table-host.js");
const { GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const { describeLifecycle } = await import("../shared/lifecycle.js");

type Notification = {
  gameId: string;
  events?: EngineEvent[];
  lastAction?: LastAction;
};

const notifications: Notification[] = [];
const warnings: string[] = [];
const recorder: import("../backend/src/session/notifier.js").SessionNotifier = {
  stateChanged: (gameId, { events, lastAction } = {}) =>
    notifications.push({ gameId, events, lastAction }),
  gameRestarted: () => {},
  engineWarning: (_gameId, message) => warnings.push(message),
  workFailed: (_gameId, message) => warnings.push(message),
  status: () => {},
};
sessionNotifier.setSessionNotifier(recorder);

function newGame(): string {
  const created = tables.createTable("crazy-eights", "SESSION-1");
  assert.ok(created.ok);
  return created.gameId;
}

/** Clients send card ids as they see them; mirror that for a seat. */
function asSeenBy(gameId: string, intent: ClientIntent): ClientIntent {
  if (intent.type !== "move") return intent;
  const salt = state.getViewSalt(gameId);
  const toView = (id: number) =>
    viewIds.toViewCardId(id, salt, intent.playerId);
  if (intent.cardIds) return { ...intent, cardIds: intent.cardIds.map(toView) };
  if (intent.cardId !== undefined) {
    return { ...intent, cardId: toView(intent.cardId) };
  }
  return intent;
}

function legalMoveFor(gameId: string, playerId: string): ClientIntent {
  const snapshot = state.projectState(gameId);
  assert.ok(snapshot, `${gameId} exists`);
  const intent = ruleEngine
    .legalIntentsForView(snapshot, state.getEvents(gameId), playerId)
    .find((candidate) => candidate.type === "move");
  assert.ok(intent, `${playerId} has a legal move`);
  return asSeenBy(gameId, intent);
}

async function startedGame(): Promise<{
  gameId: string;
  current: string;
  other: string;
}> {
  const gameId = newGame();
  const outcome = await pipeline.submitIntent({
    type: "action",
    gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(outcome.ok, "start-game is accepted");
  const current = state.projectState(gameId)?.currentPlayer;
  assert.ok(current);
  return { gameId, current, other: current === "P1" ? "P2" : "P1" };
}

test("pipeline applies a legal move sent with view card ids and notifies viewers", async () => {
  const { gameId, current } = await startedGame();
  const before = state.getEvents(gameId).length;
  notifications.length = 0;

  const outcome = await pipeline.submitIntent(legalMoveFor(gameId, current));

  assert.ok(outcome.ok);
  assert.ok(state.getEvents(gameId).length > before);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].gameId, gameId);
  assert.equal(notifications[0].lastAction?.playerId, current);
  assert.ok((notifications[0].events ?? []).length > 0);
});

test("pipeline rejects out-of-turn moves and unknown cards without touching the log", async () => {
  const { gameId, current, other } = await startedGame();
  const before = state.getEvents(gameId).length;
  const move = legalMoveFor(gameId, current);
  assert.equal(move.type, "move");

  // Card ids are per viewer: another seat replaying this intent names no card.
  const replayed = await pipeline.submitIntent({ ...move, playerId: other });
  assert.deepEqual(replayed, {
    ok: false,
    kind: "invalid",
    reason: "Unknown card",
  });

  const unknownCard = await pipeline.submitIntent({
    type: "move",
    gameId,
    playerId: current,
    fromPileId: `${current}-hand`,
    toPileId: "discard",
    cardId: 987_654_321,
  });
  assert.deepEqual(unknownCard, {
    ok: false,
    kind: "invalid",
    reason: "Unknown card",
  });

  const notYourTurn = await pipeline.submitIntent({
    type: "action",
    gameId,
    playerId: other,
    action: "draw",
  });
  assert.equal(notYourTurn.ok, false);
  assert.ok(!notYourTurn.ok && notYourTurn.kind === "invalid");
  assert.deepEqual(
    !notYourTurn.ok && notYourTurn.kind === "invalid" && notYourTurn.reason,
    { key: "It's not your turn yet." }
  );
  assert.equal(state.getEvents(gameId).length, before);
});

test("pipeline serializes intents per game", async () => {
  const { gameId, current } = await startedGame();
  const move = legalMoveFor(gameId, current);

  const [first, second] = await Promise.all([
    pipeline.submitIntent(move),
    pipeline.submitIntent(move),
  ]);

  assert.ok(first.ok);
  assert.equal(
    second.ok,
    false,
    "the duplicate sees the state after the first"
  );
});

/** Makes every seat in the game's rules report no legal intents. */
async function withNoLegalIntents(
  gameId: string,
  run: () => Promise<void>
): Promise<void> {
  const ruleModule =
    GAME_PLUGINS[state.projectState(gameId)!.rulesId].ruleModule;
  const { listLegalIntentsForPlayer, listLegalIntentsForView } = ruleModule;
  ruleModule.listLegalIntentsForPlayer = () => [];
  ruleModule.listLegalIntentsForView = () => [];
  try {
    await run();
  } finally {
    ruleModule.listLegalIntentsForPlayer = listLegalIntentsForPlayer;
    ruleModule.listLegalIntentsForView = listLegalIntentsForView;
  }
}

const isDeadlock = (event: { type: string; message?: string }) =>
  event.type === "fatal-error" &&
  (event.message ?? "").startsWith("[DEADLOCK_ASSERT]");

test("a seat that only its view lets act is not a deadlock", async () => {
  const created = tables.createTable("shithead", "SETUP-SWAP");
  assert.ok(created.ok);
  const { gameId } = created;
  const started = await pipeline.submitIntent({
    type: "action",
    gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.ok);
  const current = state.projectState(gameId)?.currentPlayer;
  assert.ok(current);

  // Moving one hand card face up leaves 2 and 4 cards: the seat can't be
  // ready, so only the view offers a way on (swapping a card back).
  assert.ok((await pipeline.submitIntent(legalMoveFor(gameId, current))).ok);
  const after = state.projectState(gameId)!;
  const events = state.getEvents(gameId);
  assert.deepEqual(
    ruleEngine.legalIntentsForPlayer(after, events, current),
    []
  );
  assert.ok(ruleEngine.legalIntentsForView(after, events, current).length > 0);

  assert.equal(state.getEvents(gameId).filter(isDeadlock).length, 0);
});

test("a bot seat that only its view lets act is a deadlock", async () => {
  const created = tables.createTable("shithead", "SETUP-SWAP");
  assert.ok(created.ok);
  const { gameId } = created;
  const started = await pipeline.submitIntent({
    type: "action",
    gameId,
    playerId: "P1",
    action: "start-game",
  });
  assert.ok(started.ok);
  const current = state.projectState(gameId)?.currentPlayer;
  assert.ok(current);
  assert.ok((await pipeline.submitIntent(legalMoveFor(gameId, current))).ok);

  // A person left the layout half-swapped and handed the seat to a bot,
  // which plays only from the bot list: the table must say it is stuck.
  await pipeline.runSeatControlChange(gameId, () =>
    state.setSeatBot(gameId, current, true)
  );
  state.setSeatBot(gameId, current, false);
  assert.equal(state.getEvents(gameId).filter(isDeadlock).length, 1);
});

test("rules that throw while listing moves are recorded as a deadlock", async () => {
  const { gameId, current } = await startedGame();
  const move = legalMoveFor(gameId, current);
  const ruleModule = GAME_PLUGINS["crazy-eights"].ruleModule;
  const { listLegalIntentsForPlayer, listLegalIntentsForView } = ruleModule;
  const broken = () => {
    throw new Error("broken list");
  };
  ruleModule.listLegalIntentsForPlayer = broken;
  ruleModule.listLegalIntentsForView = broken;
  try {
    assert.ok((await pipeline.submitIntent(move)).ok);
  } finally {
    ruleModule.listLegalIntentsForPlayer = listLegalIntentsForPlayer;
    ruleModule.listLegalIntentsForView = listLegalIntentsForView;
  }
  const deadlocks = state.getEvents(gameId).filter(isDeadlock);
  assert.equal(deadlocks.length, 1);
  assert.match(
    deadlocks[0].type === "fatal-error" ? deadlocks[0].message : "",
    /broken list/
  );
});

test("a deadlock after an intent is recorded once and notified with it", async () => {
  const { gameId, current } = await startedGame();
  const move = legalMoveFor(gameId, current);
  notifications.length = 0;

  await withNoLegalIntents(gameId, async () => {
    assert.ok((await pipeline.submitIntent(move)).ok);
    const changed = await pipeline.runSeatControlChange(gameId, () =>
      state.setSeatBot(gameId, "P2", false)
    );
    assert.equal(changed, true);
  });

  assert.equal(state.getEvents(gameId).filter(isDeadlock).length, 1);
  assert.equal(state.getEvents(gameId).at(-1)?.type, "fatal-error");
  assert.equal(notifications.length, 2);
  assert.equal(notifications[0].events?.length, 1);
  assert.ok(isDeadlock(notifications[0].events![0]));
  assert.equal(notifications[1].events, undefined);
});

test("a seat control change queued behind an intent sees the intent applied", async () => {
  const { gameId, current } = await startedGame();
  const before = state.getEvents(gameId).length;
  notifications.length = 0;

  const moved = pipeline.submitIntent(legalMoveFor(gameId, current));
  const changed = pipeline.runSeatControlChange(gameId, () => {
    assert.ok(state.getEvents(gameId).length > before, "the move came first");
    return state.setSeatBot(gameId, "P2", true);
  });

  assert.ok((await moved).ok);
  assert.equal(await changed, true);
  assert.equal(notifications.length, 2);
  assert.equal(
    state.projectState(gameId)!.players.find((p) => p.id === "P2")?.bot,
    true
  );
  // Hand the seat back before the scheduler can give the bot a turn.
  state.setSeatBot(gameId, "P2", false);

  notifications.length = 0;
  assert.equal(await pipeline.runSeatControlChange(gameId, () => false), false);
  assert.equal(notifications.length, 0, "no change, no notification");
});

test("broadcasting state never writes to the log, even in a deadlock", async () => {
  const { gameId } = await startedGame();
  const before = state.getEvents(gameId).length;

  presence.enter("broadcast-viewer", { gameId, playerId: "P1" });
  const sent: string[] = [];
  createTableHost({
    transport: {
      send: (_connectionId, event) => void sent.push(event),
      sendToGame: () => {},
      sendToAll: () => {},
      connectionsIn: async () => ["broadcast-viewer"],
      enterRoom: async () => {},
      leaveRoom: () => {},
      isInRoom: () => true,
      closeRoom: () => {},
    },
    identityOf: () => ({ userId: null, guestId: "broadcast-viewer" }),
  });
  try {
    await withNoLegalIntents(gameId, async () => {
      sessionNotifier.notifier.stateChanged(gameId);
      await new Promise((resolve) => setImmediate(resolve));
    });
  } finally {
    sessionNotifier.setSessionNotifier(recorder);
    presence.leave("broadcast-viewer");
  }

  assert.deepEqual(sent, ["game:state"]);
  assert.equal(state.getEvents(gameId).length, before);
});

test("intents for a game that is gone are rejected with a code", async () => {
  const outcome = await pipeline.submitIntent({
    type: "action",
    gameId: "no-such-game",
    playerId: "P1",
    action: "start-game",
  });
  assert.deepEqual(outcome, {
    ok: false,
    kind: "error",
    message: { key: "This game can no longer be found." },
    code: "game-not-found",
  });
});

test("an authorizer runs against the pre-move state and can refuse", async () => {
  const gameId = newGame();
  const outcome = await pipeline.submitIntent(
    { type: "action", gameId, playerId: "P1", action: "start-game" },
    (preMove) => {
      assert.equal(describeLifecycle(preMove).awaitingStart, true);
      return { ok: false, message: "Not allowed to act for this seat" };
    }
  );
  assert.deepEqual(outcome, {
    ok: false,
    kind: "error",
    message: "Not allowed to act for this seat",
  });
  assert.equal(state.getEvents(gameId).length, 0);
});

test("a reset waits for intents queued before it", async () => {
  const gameId = newGame();
  const started = pipeline.submitIntent({
    type: "action",
    gameId,
    playerId: "P1",
    action: "start-game",
  });
  const reset = pipeline.resetGame(gameId);

  assert.ok((await started).ok);
  assert.equal(await reset, true);
  assert.equal(state.getEvents(gameId).length, 0);
  assert.equal(describeLifecycle(state.projectState(gameId)!).hasDealt, false);
});

test("a fatal error is recorded in the log and shown to viewers", async () => {
  const gameId = newGame();
  notifications.length = 0;

  await pipeline.reportFatalError(gameId, "AI for player P2 is stuck.", "ai");

  const lastEvent = state.getEvents(gameId).at(-1);
  assert.equal(lastEvent?.type, "fatal-error");
  assert.deepEqual(notifications[0]?.events, [
    {
      type: "fatal-error",
      message: "AI for player P2 is stuck.",
      source: "ai",
    },
  ]);
});

test("viewer projection hides other players' cards, in the view and in animations", async () => {
  const gameId = newGame();
  notifications.length = 0;
  assert.ok(
    (
      await pipeline.submitIntent({
        type: "action",
        gameId,
        playerId: "P1",
        action: "start-game",
      })
    ).ok
  );
  const deal = notifications[0];
  const snapshot = state.projectState(gameId)!;
  const update = projection.projectUpdate(snapshot, {
    events: deal.events,
    lastAction: deal.lastAction,
  });

  const p1 = update.forViewer({
    gameId,
    playerId: "P1",
  });
  const publicView = coreProjection
    .projectChange(snapshot, projectionInputs(snapshot), {
      events: deal.events,
      lastAction: deal.lastAction,
    })
    .forViewer({ viewerId: viewIds.SPECTATOR_VIEW_ID });

  const pile = (payload: typeof p1, id: string) =>
    payload.piles.find((candidate) => candidate.id === id)!;
  assert.ok(
    pile(p1, "P1-hand").cards.every((card) => !card.faceDown && card.rank)
  );
  assert.ok(
    pile(p1, "P2-hand").cards.every(
      (card) =>
        card.faceDown && card.rank === undefined && card.suit === undefined
    )
  );
  assert.ok(pile(publicView, "P1-hand").cards.every((card) => card.faceDown));

  const dealtToP2 = (p1.lastViewEvents ?? []).filter(
    (event) => event.type === "move-cards" && event.toPileId === "P2-hand"
  );
  assert.ok(dealtToP2.length > 0);
  for (const event of dealtToP2) {
    assert.ok(event.type === "move-cards");
    assert.ok(
      (event.cardViews ?? []).every((card) => card.faceDown && !card.rank)
    );
  }

  const current = snapshot.currentPlayer!;
  const actor = update.forViewer({
    gameId,
    playerId: current,
  });
  const visibleIds = new Set(
    actor.piles.flatMap((candidate) => candidate.cards.map((card) => card.id))
  );
  const legalCardIds = (actor.legalIntents ?? []).flatMap((intent) =>
    intent.type === "move"
      ? (intent.cardIds ?? (intent.cardId !== undefined ? [intent.cardId] : []))
      : []
  );
  assert.ok(legalCardIds.length > 0);
  assert.ok(legalCardIds.every((id) => visibleIds.has(id)));
  assert.equal(publicView.legalIntents, undefined);
  assert.equal(p1.stateVersion, state.getEvents(gameId).length);
});

test("presence hands a seat to the newest connection and frees it on leave", () => {
  const gameId = "presence-game";
  presence.enter("old", { gameId, playerId: "P1" });
  const { displaced } = presence.enter("new", {
    gameId,
    playerId: "P1",
  });

  assert.equal(displaced?.id, "old");
  assert.equal(presence.getConnection("old"), undefined);
  assert.equal(presence.seatOccupantId(gameId, "P1"), "new");

  presence.leave("new");
  assert.equal(presence.seatOccupantId(gameId, "P1"), undefined);
});

test("lobby summaries count AI and live seats the same way everywhere", () => {
  const gameId = newGame();
  state.setSeatBot(gameId, "P2", true);
  presence.enter("summary-conn", { gameId, playerId: "P1" });

  const detail = tables.getGameSummary(gameId)!;
  const active = tables
    .getActiveGameSummaries()
    .find((summary) => summary.gameId === gameId)!;

  assert.equal(detail.numOccupiedSeats, 2);
  assert.equal(active.numOccupiedSeats, detail.numOccupiedSeats);
  assert.equal(detail.status, "waiting");
  presence.leave("summary-conn");
});

test("lifecycle reads the conventional rules-state fields", () => {
  assert.deepEqual(describeLifecycle({ rulesState: null }), {
    hasDealt: false,
    awaitingStart: false,
    isContinuation: false,
  });
  assert.deepEqual(
    describeLifecycle({ rulesState: { hasDealt: false, dealNumber: 2 } }),
    {
      hasDealt: false,
      awaitingStart: true,
      isContinuation: true,
    }
  );
  assert.deepEqual(
    describeLifecycle({ rulesState: { hasDealt: true, scores: { P1: 0 } } }),
    {
      hasDealt: true,
      awaitingStart: false,
      isContinuation: false,
    }
  );
});
