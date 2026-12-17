import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameView, SavedGame } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";
import { createLocalTable } from "../frontend/src/worker/localTable.js";
import type { LocalSaveStore } from "../frontend/src/worker/saveStore.js";
import { closeGame } from "../backend/src/state.js";
import {
  parseAck,
  parseServerEvent,
  type ServerEvent,
} from "../frontend/src/connection/serverConnection.js";

/**
 * The offline table answers the client's socket messages with payloads the
 * client accepts. The human plays P1 by choosing the first legal intent of its
 * own view that is not a pass (start-game included), the same choice the bots
 * make.
 */

function openTable(saves?: LocalSaveStore) {
  const events: ServerEvent[] = [];
  const waiters: Array<() => void> = [];
  const table = createLocalTable(
    (name, payload) => {
      const event = parseServerEvent(name, payload);
      assert.ok(event, `${name} passes the client's validation`);
      events.push(event);
      for (const wake of waiters.splice(0)) wake();
    },
    { saves }
  );
  const next = <K extends ServerEvent["name"]>(
    name: K,
    timeoutMs = 5000
  ): Promise<Extract<ServerEvent, { name: K }>> => {
    const seen = events.length;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no ${name} within ${timeoutMs} ms`)),
        timeoutMs
      );
      const check = () => {
        const found = events
          .slice(seen)
          .find(
            (event): event is Extract<ServerEvent, { name: K }> =>
              event.name === name
          );
        if (found) {
          clearTimeout(timer);
          resolve(found);
          return;
        }
        waiters.push(check);
      };
      check();
    });
  };
  return { table, events, next };
}

async function startedGame(rulesId: string, saves?: LocalSaveStore) {
  const local = openTable(saves);
  const started = local.next("game:start:success");
  const seatsSent = local.next("game:seats");
  local.table.command("game:start", [
    rulesId,
    "LOCAL-TABLE",
    { seatId: "P1", bots: true },
  ]);
  const { gameId } = (await started).payload;
  const seats = (await seatsSent).payload.seats;
  assert.equal(seats[0].bot, false, "P1 is the human's seat");
  assert.ok(
    seats.slice(1).every((seat) => seat.bot),
    "bots take every other seat"
  );
  return { ...local, gameId, humanSeat: seats[0].playerId };
}

const isPass = (intent: ClientIntent) =>
  intent.type === "action" && /pass/i.test(intent.action);

/**
 * Plays the human's seat until the game is won, or until `stopAfter` of the
 * human's moves when given. Returns the last view.
 */
async function playHuman(
  local: ReturnType<typeof openTable>,
  gameId: string,
  humanSeat: string,
  stopAfter = Infinity
): Promise<GameView> {
  const { table, next } = local;
  const joined = next("game:state");
  table.command("game:join", [{ gameId, playerId: humanSeat }]);
  let view: GameView = (await joined).payload;
  let moves = 0;
  const deadline = Date.now() + 60000;
  while (!view.winner && moves < stopAfter) {
    assert.ok(Date.now() < deadline, "the game finishes within a minute");
    const legal = view.legalIntents ?? [];
    const pending = next("game:state");
    if (legal.length > 0) {
      table.command("game:intent", [legal.find((i) => !isPass(i)) ?? legal[0]]);
      moves += 1;
    }
    view = (await pending).payload;
  }
  return view;
}

function memorySaves(): LocalSaveStore & { records: Map<string, SavedGame> } {
  const records = new Map<string, SavedGame>();
  return {
    records,
    get: async (gameId) => structuredClone(records.get(gameId)),
    put: async (save) => {
      records.set(save.gameId, structuredClone(save));
    },
    keep: async () => {},
    remove: async () => {},
  };
}

test("a game against bots plays to the end on the local table", async () => {
  const local = await startedGame("briscola");
  const { table, events, gameId, humanSeat } = local;
  await playHuman(local, gameId, humanSeat);
  assert.equal(
    events.filter((event) => event.name === "game:error").length,
    0,
    "no errors on the way"
  );

  const log = parseAck(
    "game:get-log",
    table.request("game:get-log", { gameId })
  );
  assert.equal(log.ok, true);
});

test("a game against bots starts with its player in the first seat and bots in the rest", async () => {
  const { table, next } = openTable();
  const started = next("game:start:success");
  const seatsSent = next("game:seats");
  table.command("game:start", ["briscola", "BOTS-AT-ONCE", { bots: true }]);
  assert.equal((await started).payload.seatId, "P1");
  const seats = (await seatsSent).payload.seats;
  assert.equal(seats[0].occupied, true);
  assert.ok(seats.slice(1).every((seat) => seat.bot));
});

test("game data is answered by the local table", () => {
  const { table } = openTable();
  const list = parseAck("games:list", table.request("games:list", {}));
  assert.ok(list.games.some((game) => game.id === "briscola"));
  const definition = parseAck(
    "game:definition",
    table.request("game:definition", { rulesId: "briscola" })
  );
  assert.equal(definition.ok, true);
});

test("the last seat a person can take stays with people", async () => {
  const { table, next, gameId, humanSeat } = await startedGame("briscola");

  const refusal = next("game:error");
  table.command("game:set-seat-ai", [{ gameId, seatId: humanSeat, bot: true }]);
  assert.deepEqual((await refusal).payload.message, {
    key: "At least one seat needs a person.",
  });
});

test("a game reopened from the device's save after a restart plays on to the end", async () => {
  const saves = memorySaves();
  const first = await startedGame("briscola", saves);
  const { gameId, humanSeat } = first;
  await playHuman(first, gameId, humanSeat, 5);
  const before = saves.records.get(gameId)?.moves.length ?? 0;
  assert.ok(before > 5, "the bots' moves are saved too");

  // The app restarts: the game is only on the device.
  closeGame(gameId);
  const second = openTable(saves);
  const view = await playHuman(second, gameId, humanSeat);
  assert.ok(view.winner || view.outcome, "the reopened game finished");
  assert.equal(
    second.events.filter((event) => event.name === "game:error").length,
    0,
    "no errors after reopening"
  );
  assert.ok(saves.records.get(gameId)!.moves.length > before);
});
