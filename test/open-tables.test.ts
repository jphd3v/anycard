import { test } from "node:test";
import assert from "node:assert/strict";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const state = await import("../backend/src/state.js");
const gameTables = await import("../backend/src/session/tables.js");
const seating = await import("../backend/src/session/seating.js");
const tables = await import("../backend/src/session/open-tables.js");
const { describeLifecycle } = await import("../shared/lifecycle.js");

/** Tables with people and room for more, as the family sees them on Home. */

let count = 0;
function newGame(rulesId = "ristiseiska"): string {
  count += 1;
  const created = gameTables.createTable(rulesId, `OPEN-${count}`);
  assert.ok(created.ok);
  return created.gameId;
}

const member = (name: string) => ({
  userId: `user-${name}`,
  userName: name,
  guestId: null,
});

function sit(
  connectionId: string,
  gameId: string,
  seatId: string,
  name: string
) {
  const outcome = seating.takeSeat(connectionId, {
    gameId,
    seatId,
    identity: member(name),
  });
  assert.ok(outcome.ok, `${name} sits at ${seatId}`);
}

const dealt = (gameId: string) =>
  describeLifecycle(state.projectState(gameId)!).hasDealt;

test("a table someone sat at with seats still free is open, with who sits where", () => {
  const gameId = newGame();
  assert.equal(tables.openTable(gameId), null, "nobody there yet");

  sit("anna", gameId, "P2", "Anna");
  const table = tables.openTable(gameId);
  assert.ok(table);
  assert.deepEqual(
    table.seats.map((seat) => [seat.seatId, seat.holder, seat.isBot]),
    [
      ["P1", null, false],
      ["P2", "Anna", false],
      ["P3", null, false],
    ]
  );
  assert.ok(tables.openTables().some((t) => t.gameId === gameId));
});

test("filling the empty seats with bots starts the table and takes it off the list", async () => {
  const gameId = newGame();
  sit("anna", gameId, "P1", "Anna");

  const filled = await seating.fillWithBots("anna", gameId);
  assert.ok(filled.ok);
  assert.deepEqual(filled.ok && filled.filled, ["P2", "P3"]);
  assert.equal(tables.openTable(gameId), null);

  assert.equal(await tables.dealWhenFull(gameId, 1), true);
  assert.equal(dealt(gameId), true);
});

test("only someone seated at the table fills it with bots", async () => {
  const gameId = newGame();
  sit("anna", gameId, "P1", "Anna");
  const outcome = await seating.fillWithBots("stranger", gameId);
  assert.equal(outcome.ok, false);
  assert.ok(tables.openTable(gameId), "still open");
});

test("the last person to sit down starts a table with people; a game against bots waits for its player", async () => {
  const family = newGame("crazy-eights");
  sit("anna", family, "P1", "Anna");
  assert.equal(await tables.dealWhenFull(family, 2), false, "a seat is free");
  sit("pekka", family, "P2", "Pekka");
  assert.equal(await tables.dealWhenFull(family, 2), true);
  assert.equal(dealt(family), true);
  assert.equal(await tables.dealWhenFull(family, 2), false, "dealt once");

  const bots = newGame("crazy-eights");
  sit("solo", bots, "P1", "Solo");
  await seating.fillWithBots("solo", bots);
  assert.equal(await tables.dealWhenFull(bots, 2), false);
  assert.equal(dealt(bots), false);
});
