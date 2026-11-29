import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView, OpenTable, SeatView } from "../shared/schemas.js";
import {
  createFirstDealWatch,
  createTableEntry,
  linkedEntry,
  linkedTable,
  playRoute,
  type EntryInputs,
  type EntryPorts,
} from "../frontend/src/session/tableEntry.js";

const seat = (seatId: string, bot: boolean): SeatView => ({ seatId, bot });

const view = (gameId = "g", hasDealt = false): GameView => ({
  gameId,
  rulesId: "three-seats",
  gameName: "Three seats",
  stateVersion: 1,
  piles: [],
  seats: [seat("P1", false), seat("P2", true)],
  currentPlayer: null,
  winner: null,
  actions: { rows: 0, cols: 0, cells: [] },
  scoreboards: [],
  rulesState: { hasDealt },
});

test("the first deal waits for the table's layout, then happens once", () => {
  const watch = createFirstDealWatch();
  const input = { gameId: "g", view: view(), seatId: "P1", tableDrawn: false };
  assert.equal(watch.check(input), false);
  assert.equal(watch.check({ ...input, tableDrawn: true }), true);
  assert.equal(watch.check({ ...input, tableDrawn: true }), false);
});

test("a game is looked at once even when it was not ready to deal", () => {
  const watch = createFirstDealWatch();
  const waiting = view();
  waiting.seats = [seat("P1", false), seat("P2", false)];
  const input = { gameId: "g", view: waiting, seatId: "P1", tableDrawn: true };
  assert.equal(watch.check(input), false);
  assert.equal(watch.check({ ...input, view: view() }), false);
});

test("the first deal ignores a view of another game and starts afresh in the next", () => {
  const watch = createFirstDealWatch();
  const base = { seatId: "P1", tableDrawn: true };
  assert.equal(
    watch.check({ ...base, gameId: "g", view: view("other") }),
    false
  );
  assert.equal(watch.check({ ...base, gameId: "g", view: view("g") }), true);
  assert.equal(watch.check({ ...base, gameId: null, view: null }), false);
  assert.equal(watch.check({ ...base, gameId: "g", view: view("g") }), true);
});

const family: OpenTable[] = [];

test("Play waits for a connecting app, then picks bots or a family table", () => {
  const base = { isOffline: false, familyKnown: false, openTables: family };
  assert.equal(playRoute({ ...base, connection: "connecting" }), "wait");
  assert.equal(playRoute({ ...base, connection: "online" }), "wait");
  assert.equal(
    playRoute({ ...base, connection: "online", familyKnown: true }),
    "family"
  );
  assert.equal(
    playRoute({
      ...base,
      connection: "online",
      familyKnown: true,
      openTables: null,
    }),
    "bots"
  );
  assert.equal(playRoute({ ...base, connection: "offline" }), "bots");
  assert.equal(
    playRoute({ ...base, isOffline: true, connection: "connecting" }),
    "bots"
  );
});

const seats = [
  {
    playerId: "N",
    name: "North",
    occupied: true,
    ownerLabel: "Anna",
    bot: false,
  },
  { playerId: "E", occupied: false, bot: true },
  { playerId: "S", occupied: false, bot: false },
];

test("a link to a game without a seat in it is a table with its seats", () => {
  const table = linkedTable({
    joinSheet: true,
    gameId: "g",
    seatsGameId: "g",
    rulesId: "bridge",
    gameName: null,
    seats,
  });
  assert.ok(table);
  assert.equal(table.gameName, "Game");
  assert.deepEqual(
    table.seats.map((s) => [s.seatId, s.holder, s.isBot]),
    [
      ["N", "Anna", false],
      ["E", null, true],
      ["S", null, false],
    ]
  );
  assert.deepEqual(linkedEntry(table), { kind: "sit", seatId: "S" });
});

test("there is no linked table without a join sheet or before its seats are known", () => {
  const base = { rulesId: "bridge", gameName: "Bridge", seats };
  assert.equal(
    linkedTable({ ...base, joinSheet: false, gameId: "g", seatsGameId: "g" }),
    null
  );
  assert.equal(
    linkedTable({ ...base, joinSheet: true, gameId: "g", seatsGameId: "x" }),
    null
  );
});

test("a full table seats nobody", () => {
  const table = linkedTable({
    joinSheet: true,
    gameId: "g",
    seatsGameId: "g",
    rulesId: "bridge",
    gameName: "Bridge",
    seats: [{ playerId: "N", occupied: true, ownerLabel: "Anna", bot: false }],
  });
  assert.ok(table);
  assert.deepEqual(linkedEntry(table), { kind: "full" });
});

function fakeEntry() {
  const calls: string[] = [];
  const ports: EntryPorts = {
    playAgainstBots: (rulesId, seed, online) =>
      calls.push(`bots ${rulesId} ${seed ?? "-"} ${online}`),
    openFamilyTable: (rulesId, seatId, seed) =>
      calls.push(`family ${rulesId} ${seatId} ${seed ?? "-"}`),
    joinTable: (gameId, rulesId, seatId) =>
      calls.push(`join ${gameId} ${rulesId} ${seatId}`),
    cancelStart: () => calls.push("cancel"),
    firstSeatOf: async (rulesId) =>
      rulesId === "none"
        ? undefined
        : rulesId === "broken"
          ? Promise.reject(new Error("no"))
          : "N",
    startFirstDeal: (v, seatId) => calls.push(`deal ${v.gameId} ${seatId}`),
    tableFull: () => calls.push("full"),
    openFailed: (error) => calls.push(`failed ${(error as Error).message}`),
  };
  const entry = createTableEntry(ports);
  const inputs: EntryInputs = {
    isOffline: false,
    connection: "connecting",
    familyKnown: false,
    openTables: [],
    gameId: null,
    view: null,
    seatId: null,
    tableDrawn: false,
    linked: null,
  };
  return { entry, calls, inputs };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("Play waits for the connection, then runs against bots on this device", () => {
  const { entry, calls, inputs } = fakeEntry();
  entry.sync(inputs);
  entry.play("bridge", "s1");
  assert.equal(entry.waiting(), true);
  assert.deepEqual(calls, []);
  entry.sync({ ...inputs, connection: "offline" });
  assert.equal(entry.waiting(), false);
  assert.deepEqual(calls, ["bots bridge s1 true"]);
  entry.sync({ ...inputs, connection: "offline" });
  assert.deepEqual(calls, ["bots bridge s1 true"]);
});

test("Play opens a family table in the game's first seat once the family is known", async () => {
  const { entry, calls, inputs } = fakeEntry();
  entry.play("bridge");
  entry.sync({ ...inputs, connection: "online", familyKnown: true });
  await settle();
  assert.deepEqual(calls, ["family bridge N -"]);
});

test("a family table that cannot be opened is reported, and a game without seats opens nothing", async () => {
  const { entry, calls, inputs } = fakeEntry();
  const online = {
    ...inputs,
    connection: "online" as const,
    familyKnown: true,
  };
  entry.sync(online);
  entry.play("broken");
  entry.play("none");
  await settle();
  assert.deepEqual(calls, ["failed no"]);
});

test("cancelling drops a Play that is still waiting and stops the table opening", () => {
  const { entry, calls, inputs } = fakeEntry();
  entry.sync(inputs);
  entry.play("bridge");
  entry.cancel();
  entry.sync({ ...inputs, connection: "offline" });
  assert.equal(entry.waiting(), false);
  assert.deepEqual(calls, ["cancel"]);
});

test("a subscriber hears when Play starts and stops waiting", () => {
  const { entry, inputs } = fakeEntry();
  let heard = 0;
  entry.subscribe(() => (heard += 1));
  entry.sync(inputs);
  entry.play("bridge");
  entry.sync({ ...inputs, connection: "offline" });
  assert.equal(heard, 2);
});

test("the first deal waits for the layout and happens once", () => {
  const { entry, calls, inputs } = fakeEntry();
  const at = { ...inputs, gameId: "g", view: view(), seatId: "P1" };
  entry.sync(at);
  assert.deepEqual(calls, []);
  entry.sync({ ...at, tableDrawn: true });
  entry.sync({ ...at, tableDrawn: true });
  assert.deepEqual(calls, ["deal g P1"]);
});

test("a link to a game sits down once; a full table is said and not retried", () => {
  const { entry, calls, inputs } = fakeEntry();
  const open = linkedTable({
    joinSheet: true,
    gameId: "g",
    seatsGameId: "g",
    rulesId: "bridge",
    gameName: "Bridge",
    seats,
  });
  entry.sync({ ...inputs, linked: open });
  entry.sync({ ...inputs, linked: open });
  assert.deepEqual(calls, ["join g bridge S"]);
  entry.sync(inputs);
  entry.sync({ ...inputs, linked: open });
  assert.deepEqual(calls, ["join g bridge S", "join g bridge S"]);

  const fullTable = linkedTable({
    joinSheet: true,
    gameId: "h",
    seatsGameId: "h",
    rulesId: "bridge",
    gameName: "Bridge",
    seats: [{ playerId: "N", occupied: true, ownerLabel: "Anna", bot: false }],
  });
  entry.sync({ ...inputs, linked: fullTable });
  entry.sync({ ...inputs, linked: fullTable });
  assert.deepEqual(calls.slice(2), ["full"]);
});
