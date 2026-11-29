import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameView } from "../shared/schemas.js";
import { createMemoryConnection } from "../frontend/src/connection/memoryConnection.js";
import {
  createTableIntents,
  type TableActor,
} from "../frontend/src/table/tableIntents.js";

type Seat = { seatId: string; bot: boolean };

function makeView(options: {
  currentPlayer?: string | null;
  legalIntents?: ClientIntent[];
  seats?: Seat[];
}): GameView {
  return {
    gameId: "g1",
    rulesId: "durak",
    currentPlayer: options.currentPlayer ?? "P1",
    legalIntents: options.legalIntents,
    seats: options.seats ?? [
      { seatId: "P1", bot: false },
      { seatId: "P2", bot: false },
    ],
    piles: [
      {
        id: "P1-hand",
        cards: [11, 12, 13].map((id) => ({ id, faceDown: false })),
      },
    ],
  } as GameView;
}

function harness() {
  const connection = createMemoryConnection();
  const calls: string[] = [];
  const refusals: string[] = [];
  const evaluating: boolean[] = [];
  let pendingStart: (() => void) | null = null;
  const intents = createTableIntents({
    connection,
    presenter: {
      applyOptimisticMove: (move, cardIds) =>
        calls.push(`move ${move.fromPileId}->${move.toPileId} [${cardIds}]`),
      applyOptimisticReorder: (pileId, from, to) =>
        calls.push(`reorder ${pileId} ${from}->${to}`),
      markStartGamePending: (kind) => calls.push(`start pending ${kind}`),
      startAfterRestart: (start) => {
        calls.push("start after restart");
        pendingStart = start;
      },
    },
    setEvaluating: (value) => evaluating.push(value),
    refuse: (message) => refusals.push(message),
  });
  const sentIntents = () =>
    connection.sent
      .filter((command) => command.name === "game:intent")
      .map((command) => command.args[0] as ClientIntent);
  return {
    connection,
    intents,
    calls,
    refusals,
    evaluating,
    sentIntents,
    runPendingStart: () => pendingStart?.(),
  };
}

const actor = (view: GameView, seatId = "P1"): TableActor => ({ view, seatId });

const multiCardMove: ClientIntent = {
  type: "move",
  gameId: "g1",
  playerId: "P1",
  fromPileId: "P1-hand",
  toPileId: "table",
  cardIds: [11, 12],
};

test("dropping a card sends the legal intent, shown optimistically", () => {
  const view = makeView({ legalIntents: [multiCardMove] });
  const { intents, calls, sentIntents, evaluating } = harness();

  intents.moveCard(
    actor(view),
    {
      fromPileId: "P1-hand",
      toPileId: "table",
      cardId: 12,
    },
    "drag"
  );

  assert.deepEqual(sentIntents(), [multiCardMove]);
  assert.deepEqual(calls, ["move P1-hand->table [11,12]"]);
  assert.deepEqual(evaluating, [true]);
});

test("a click sends the move without showing it first, so it animates", () => {
  const view = makeView({ legalIntents: [multiCardMove] });
  const { intents, calls, sentIntents, evaluating } = harness();

  intents.moveCard(
    actor(view),
    {
      fromPileId: "P1-hand",
      toPileId: "table",
      cardId: 12,
    },
    "click"
  );

  assert.deepEqual(sentIntents(), [multiCardMove]);
  assert.deepEqual(calls, []);
  assert.deepEqual(evaluating, [true]);
});

test("a card move waits for the seat's turn", () => {
  const view = makeView({ currentPlayer: "P2" });
  const { intents, sentIntents, refusals } = harness();
  const move = { fromPileId: "P1-hand", toPileId: "table", cardId: 11 };

  intents.moveCard(actor(view), move, "drag");
  intents.reorderCard(actor(view), {
    pileId: "P1-hand",
    cardId: 11,
    fromIndex: 0,
    toIndex: 1,
  });
  assert.deepEqual(sentIntents(), []);
  assert.deepEqual(refusals, ["It's not your turn", "It's not your turn"]);
});

test("nothing is sent for a seat the AI runs", () => {
  const view = makeView({
    legalIntents: [multiCardMove],
    seats: [{ seatId: "P1", bot: true }],
  });
  const { intents, sentIntents } = harness();

  intents.moveCard(
    actor(view),
    {
      fromPileId: "P1-hand",
      toPileId: "table",
      cardId: 11,
    },
    "drag"
  );
  assert.equal(intents.pressAction(actor(view), "draw"), false);
  assert.deepEqual(sentIntents(), []);
});

test("an action is sent only when it is legal, wherever it was pressed", () => {
  const draw: ClientIntent = {
    type: "action",
    gameId: "g1",
    playerId: "P1",
    action: "draw",
  };
  const view = makeView({ legalIntents: [draw] });
  const { intents, sentIntents, refusals } = harness();

  assert.equal(intents.pressAction(actor(view), "pass"), false);
  assert.deepEqual(refusals, ["This action is not available right now."]);
  assert.equal(intents.pressAction(actor(view), "draw"), true);
  assert.deepEqual(sentIntents(), [draw]);
});

test("a reorder is shown at once and sent with its target index", () => {
  const view = makeView({});
  const { intents, calls, sentIntents } = harness();

  intents.reorderCard(actor(view), {
    pileId: "P1-hand",
    cardId: 13,
    fromIndex: 2,
    toIndex: 1,
  });

  assert.deepEqual(calls, ["reorder P1-hand 2->1"]);
  const [sent] = sentIntents();
  assert.equal(sent?.type === "move" ? sent.targetIndex : undefined, 1);
});

test("restarting deals the first hand for a seated player, with or without a seed", () => {
  for (const seed of [undefined, "SEED-2"]) {
    const { intents, connection, calls, sentIntents, runPendingStart } =
      harness();
    intents.restartAndDeal(actor(makeView({})), {
      seed,
      stillInGame: () => true,
    });
    runPendingStart();

    assert.equal(
      connection.sent[0]?.name,
      seed ? "game:reset-seed" : "game:reset"
    );
    assert.deepEqual(calls, ["start after restart"]);
    assert.deepEqual(
      sentIntents().map((intent) => intent.type === "action" && intent.action),
      ["start-game"]
    );
  }
});

test("a restart deals nothing once the player has left", () => {
  const leaver = harness();
  leaver.intents.restartAndDeal(actor(makeView({})), {
    stillInGame: () => false,
  });
  leaver.runPendingStart();
  assert.deepEqual(leaver.sentIntents(), []);
});
