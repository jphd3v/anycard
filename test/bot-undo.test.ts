import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameEvent, GameState } from "../shared/schemas.js";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { legalIntentsForPlayer, stepIntent } =
  await import("./integration/runner/validate.js");
const { withoutUndos } = await import("../backend/src/ai/undo.js");

configureGameData(fsGameData);

const isPass = (intent: ClientIntent) =>
  intent.type === "action" && /pass/i.test(intent.action);

/**
 * When its playouts cannot tell moves apart, as in a long Canasta match,
 * a bot plays its first move that is not a pass. Canasta lets a player take
 * back a card laid this turn, so that bot laid a card down and took it back
 * forever. Without moves that undo its own, the turn goes round.
 */
test("a bot playing its first move does not lay down and take back forever", async () => {
  let state: GameState = {
    ...loadAndValidateGameConfig("canasta", "BOTS-1"),
    gameId: "undo",
  };
  const events: GameEvent[] = [];
  let turnsPassed = 0;
  for (let moves = 0; moves < 300 && turnsPassed < 12; moves += 1) {
    const seat = state.currentPlayer ?? state.players[0].id;
    const legal = withoutUndos(
      legalIntentsForPlayer(state, events, seat),
      events,
      seat,
      (intent) => intent
    );
    const intent = legal.find((i) => !isPass(i)) ?? legal[0];
    assert.ok(intent, "a move is legal");
    const result = await stepIntent(state, events, intent);
    assert.ok(result.valid, JSON.stringify(intent));
    events.push(...result.engineEvents);
    if (result.state.currentPlayer !== state.currentPlayer) turnsPassed += 1;
    state = result.state;
  }
  assert.ok(turnsPassed >= 12, `the turn passed ${turnsPassed} times`);
});

/**
 * A bot that melds short of a requirement may be left only moves that undo
 * its own: taking cards back and laying them down again. Choosing among those
 * freely cycles for ever (a Canasta bot did); taking back unwinds the turn to
 * where other moves, such as a discard, are open again.
 */
test("a bot with only undoing moves takes cards back rather than laying them down again", () => {
  const move = (
    fromPileId: string,
    toPileId: string,
    cardIds: [number, ...number[]]
  ): ClientIntent => ({
    type: "move",
    gameId: "g",
    playerId: "W",
    fromPileId,
    toPileId,
    cardIds,
  });
  const events: GameEvent[] = [
    {
      id: 1,
      gameId: "g",
      playerId: null,
      type: "set-current-player",
      player: "W",
    },
    {
      id: 2,
      gameId: "g",
      playerId: null,
      type: "move-cards",
      fromPileId: "W-hand",
      toPileId: "meld",
      cardIds: [1, 2, 3],
    },
    {
      id: 3,
      gameId: "g",
      playerId: null,
      type: "move-cards",
      fromPileId: "meld",
      toPileId: "W-hand",
      cardIds: [1],
    },
  ];
  const takeBack = move("meld", "W-hand", [2]);
  const layAgain = move("W-hand", "meld", [1]);
  const kept = withoutUndos(
    [layAgain, takeBack],
    events,
    "W",
    (intent) => intent,
    (pileId) => pileId === "W-hand"
  );
  assert.deepEqual(kept, [takeBack]);
});
