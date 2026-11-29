import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameState } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";
import { projectState, setSeatBot } from "../backend/src/state.js";
import {
  authorizeSeatIntent,
  createGame,
  refuseBotChange,
  refuseSeatTaking,
  seatStatusOf,
} from "../backend/src/session/table-rules.js";

/**
 * The table decisions the server and the offline worker share, checked
 * without either host: crazy-eights has two seats, P1 and P2.
 */

let gameCount = 0;
function newGame(): GameState {
  gameCount += 1;
  return createGame(
    "crazy-eights",
    `TABLE-RULES-${gameCount}`,
    `table-rules-${gameCount}`
  );
}

function current(gameId: string): GameState {
  const state = projectState(gameId);
  assert.ok(state);
  return state;
}

const draw = (gameId: string, playerId: string): ClientIntent => ({
  type: "action",
  gameId,
  playerId,
  action: "draw",
});

test("a game is created under the host's id and kept in the store", () => {
  const state = createGame("crazy-eights", "TABLE-RULES-SEED", "chosen-id");
  assert.equal(state.gameId, "chosen-id");
  assert.equal(state.seed, "TABLE-RULES-SEED");
  assert.equal(current("chosen-id").rulesId, "crazy-eights");
});

test("a player acts only for their own seat, and never for a bot's", () => {
  const { gameId } = newGame();
  assert.ok(authorizeSeatIntent(current(gameId), "P1", draw(gameId, "P1")).ok);
  assert.deepEqual(
    authorizeSeatIntent(current(gameId), "P1", draw(gameId, "P2")),
    { ok: false, message: { key: "Not allowed to act for this seat" } }
  );
  assert.deepEqual(
    authorizeSeatIntent(current(gameId), "P1", draw(gameId, "P9")),
    { ok: false, message: { key: "Seat not found" }, code: "join-rejected" }
  );

  assert.ok(setSeatBot(gameId, "P1", true));
  assert.deepEqual(
    authorizeSeatIntent(current(gameId), "P1", draw(gameId, "P1")),
    { ok: false, message: { key: "A bot is playing this seat." } }
  );
});

test("anyone seated may start the game, as any seat", () => {
  const { gameId } = newGame();
  const start: ClientIntent = {
    type: "action",
    gameId,
    playerId: "P2",
    action: "start-game",
  };
  assert.deepEqual(authorizeSeatIntent(current(gameId), "P1", start), {
    ok: true,
    intent: start,
  });
});

test("a person may sit only in a known seat no bot plays", () => {
  const { gameId } = newGame();
  assert.equal(refuseSeatTaking(current(gameId), "P2"), null);
  assert.deepEqual(refuseSeatTaking(current(gameId), "P9"), {
    ok: false,
    message: { key: "Player seat not recognized" },
    code: "join-rejected",
  });

  assert.ok(setSeatBot(gameId, "P2", true));
  assert.deepEqual(refuseSeatTaking(current(gameId), "P2"), {
    ok: false,
    message: { key: "A bot is playing this seat." },
    code: "join-rejected",
    resendSeats: true,
  });
});

test("a seat goes to a bot only if it is free and another seat stays with people", () => {
  const { gameId } = newGame();
  const change = (seatId: string, bot: boolean, occupied = false) =>
    refuseBotChange(current(gameId), { seatId, bot, occupied });

  assert.deepEqual(change("P2", true, true), {
    key: "Someone is sitting there, so a bot can't take the seat.",
  });
  assert.deepEqual(change("P9", true), { key: "Seat not found" });
  assert.equal(change("P2", true), null);

  assert.ok(setSeatBot(gameId, "P2", true));
  assert.deepEqual(change("P1", true), {
    key: "At least one seat needs a person.",
  });
  assert.equal(change("P2", false, true), null, "people may always take back");
});

test("a finished game's seats stay as they are", () => {
  const finished: GameState = { ...newGame(), winner: "P1" };
  assert.deepEqual(
    refuseBotChange(finished, {
      seatId: "P2",
      bot: false,
      occupied: false,
    }),
    { key: "Cannot set AI seat after game end" }
  );
});

test("the seat picture shows who sits where, and owner labels only when known", () => {
  const { gameId } = newGame();
  assert.ok(setSeatBot(gameId, "P2", true));

  const local = seatStatusOf(current(gameId), {
    isOccupied: (player) => player.id === "P1",
  });
  assert.equal(local.gameId, gameId);
  assert.equal(local.seed, current(gameId).seed);
  assert.deepEqual(
    local.seats.map(({ playerId, occupied, bot }) => ({
      playerId,
      occupied,
      bot,
    })),
    [
      { playerId: "P1", occupied: true, bot: false },
      { playerId: "P2", occupied: false, bot: true },
    ]
  );
  assert.ok(local.seats.every((seat) => !("ownerLabel" in seat)));

  const online = seatStatusOf(current(gameId), {
    isOccupied: () => false,
    ownerLabel: (seatId) => (seatId === "P1" ? "Anna" : undefined),
  });
  assert.equal(online.seats[0].ownerLabel, "Anna");
  assert.ok(!("ownerLabel" in online.seats[1]));
});
