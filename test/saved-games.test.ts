import { isOver } from "../shared/outcome.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClientIntent, GameView, SavedGame } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";
import * as state from "../backend/src/state.js";
import { ALL_GAME_PLUGINS } from "../backend/src/rules/registry.js";
import { createLocalTable } from "../frontend/src/worker/localTable.js";
import { memorySaveStore } from "../frontend/src/worker/saveStore.js";
import { comparableView } from "./view-compare.js";
import { english, type Text } from "../shared/phrase.js";

/**
 * Every game played on the device must survive a restart (docs/adr/0006).
 * Each registered game is played on the local table with a save store, the
 * table is dropped from memory as an app restart would, and a new table must
 * show every seat the same view from the save alone. A save a newer version
 * cannot fully replay, or cannot read at all, is never lost.
 */

const MAX_MOVES = 40;
const SEED = "SAVED-GAMES";

type Event = { name: string; payload: unknown };

function openTable(store: ReturnType<typeof memorySaveStore>) {
  const events: Event[] = [];
  const waiters: Array<() => void> = [];
  const table = createLocalTable(
    (name, payload) => {
      events.push({ name, payload });
      for (const wake of waiters.splice(0)) wake();
    },
    { saves: store }
  );
  const next = (names: string[]) => {
    const seen = events.length;
    return new Promise<Event>((resolve) => {
      const check = () => {
        const found = events.slice(seen).find((e) => names.includes(e.name));
        if (found) resolve(found);
        else waiters.push(check);
      };
      check();
    });
  };
  const viewOf = async (gameId: string, seat: string) => {
    const shown = next(["game:state"]);
    table.command("game:join", [{ gameId, playerId: seat }]);
    return (await shown).payload as GameView;
  };
  // stateVersion counts every logged event, including the engine's own
  // fatal-error diagnostics, which are not moves and are not replayed.
  const views = async (gameId: string, seats: string[]) => {
    const game = state.projectState(gameId)!;
    const result: Record<string, unknown> = {};
    for (const seat of seats) {
      const view: Partial<GameView> = await viewOf(gameId, seat);
      delete view.stateVersion;
      result[seat] = comparableView(view as GameView, game, seat);
    }
    return result;
  };
  return { table, events, next, viewOf, views };
}

const isPass = (intent: ClientIntent) =>
  intent.type === "action" && /pass/i.test(intent.action);

/** Plays up to MAX_MOVES moves, each by the seat that may act, and saves. */
async function playAndSave(rulesId: string) {
  const store = memorySaveStore();
  const local = openTable(store);
  const started = local.next(["game:start:success"]);
  local.table.command("game:start", [rulesId, SEED]);
  const { gameId } = (await started).payload as { gameId: string };
  const seats = state.projectState(gameId)!.players.map((p) => p.id);

  let moves = 0;
  while (moves < MAX_MOVES && !isOver(state.projectState(gameId)!)) {
    const current = state.projectState(gameId)!.currentPlayer;
    const order = [
      ...seats.filter((seat) => seat === current),
      ...seats.filter((seat) => seat !== current),
    ];
    let played = false;
    for (const seat of order) {
      const legal = (await local.viewOf(gameId, seat)).legalIntents ?? [];
      if (legal.length === 0) continue;
      const answered = local.next(["game:state", "game:error", "game:invalid"]);
      local.table.command("game:intent", [
        legal.find((intent) => !isPass(intent)) ?? legal[0],
      ]);
      assert.equal((await answered).name, "game:state");
      played = true;
      break;
    }
    if (!played) break;
    moves += 1;
  }

  const before = await local.views(gameId, seats);
  await waitForSave(store, gameId, moves);
  return { store, gameId, seats, moves, before };
}

async function waitForSave(
  store: ReturnType<typeof memorySaveStore>,
  gameId: string,
  moves: number
) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const saved = store.games.get(gameId) as SavedGame | undefined;
    if (saved && saved.moves.length === moves) return saved;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`the save of ${gameId} reaches ${moves} moves`);
}

/** Drops the game from memory, as closing the app does. */
function restart(gameId: string) {
  assert.ok(state.closeGame(gameId));
}

for (const plugin of ALL_GAME_PLUGINS) {
  test(`${plugin.id}: a game on the device survives a restart`, async () => {
    const { store, gameId, seats, moves, before } = await playAndSave(
      plugin.id
    );
    assert.ok(moves > 0, "the game makes progress");
    restart(gameId);

    const reopened = openTable(store);
    const seatsShown = reopened.next(["game:seats", "game:error"]);
    reopened.table.command("game:watch", [{ gameId }]);
    assert.equal((await seatsShown).name, "game:seats");
    assert.deepEqual(await reopened.views(gameId, seats), before);
    state.closeGame(gameId);
  });
}

test("a move a newer version refuses keeps the full record and resumes before it", async () => {
  const { store, gameId, moves } = await playAndSave("briscola");
  restart(gameId);
  const original = structuredClone(store.games.get(gameId)) as SavedGame;
  const broken = Math.floor(moves / 2);
  const tampered = structuredClone(original);
  tampered.moves[broken] = {
    type: "action",
    playerId: "P1",
    action: "no-such-action",
  };
  store.games.set(gameId, tampered);

  const reopened = openTable(store);
  const message = reopened.next(["game:status"]);
  const seatsShown = reopened.next(["game:seats", "game:error"]);
  reopened.table.command("game:watch", [{ gameId }]);
  assert.match(
    english(((await message).payload as { message: Text }).message),
    new RegExp(`continues from move ${broken} of ${moves}`)
  );
  assert.equal((await seatsShown).name, "game:seats");
  assert.deepEqual(store.kept, [{ gameId, record: tampered }]);
  const resaved = await waitForSave(store, gameId, broken);
  assert.deepEqual(resaved.moves, original.moves.slice(0, broken));
  state.closeGame(gameId);
});

test("a save from a newer version is left untouched", async () => {
  const store = memorySaveStore();
  const future = { format: 2, gameId: "future-game", anything: [1, 2, 3] };
  store.games.set("future-game", structuredClone(future));

  const local = openTable(store);
  const refused = local.next(["game:error"]);
  local.table.command("game:watch", [{ gameId: "future-game" }]);
  const payload = (await refused).payload as {
    message: { key: string };
    code?: string;
  };
  // One answer that says why, and the game is not called missing.
  assert.match(payload.message.key, /newer version/);
  assert.equal(payload.code, "save-unreadable");
  assert.deepEqual(store.games.get("future-game"), future);
  assert.deepEqual(store.kept, []);
});
