import { isOver } from "../shared/outcome.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ClientIntent, GameState, GameView } from "../shared/schemas.js";
import { comparableView } from "./view-compare.js";

// Session modules read configuration on import; keep identity and saves off.
process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const state = await import("../backend/src/state.js");
const tables = await import("../backend/src/session/tables.js");
const presence = await import("../backend/src/session/presence.js");
const pipeline = await import("../backend/src/session/intent-pipeline.js");
const tableActions = await import("../backend/src/session/table-actions.js");
const seating = await import("../backend/src/session/seating.js");
const projection = await import("../backend/src/session/viewer-projection.js");
const viewIds = await import("../backend/src/view-ids.js");
const { ALL_GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const { createLocalTable } =
  await import("../frontend/src/worker/localTable.js");
const { bundledGameData } =
  await import("../frontend/src/worker/bundledGameData.js");
const { parseServerEvent } =
  await import("../frontend/src/connection/serverConnection.js");

/**
 * The server and the offline worker must show every seat the same table. Each
 * registered game is played from its real start on the server (tables, seated
 * connections, the intent pipeline and the server's projection, reading
 * rules/ from disk); the same moves are then replayed on the worker's local
 * table with no bots, reading the files the way the worker bundles them.
 * After every move each seat's view and legal intents must match. Card ids
 * are compared as engine ids, because each game has its own view salt, and
 * facts about the online table (owner labels, presence) are left out.
 */

const MAX_MOVES = 60;
const SEED = "SERVER-WORKER-PARITY";
const bundledRoot = "../../../rules";
const rulesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../rules"
);
const bundledFiles: Record<string, string> = {};
for (const game of fs.readdirSync(rulesDir, { withFileTypes: true })) {
  if (!game.isDirectory()) continue;
  // Only files, as the worker's bundle globs rules/*/*; tools may leave
  // folders of their own under rules/.
  const entries = fs.readdirSync(path.join(rulesDir, game.name), {
    withFileTypes: true,
  });
  for (const file of entries) {
    if (!file.isFile()) continue;
    bundledFiles[`${bundledRoot}/${game.name}/${file.name}`] = fs.readFileSync(
      path.join(rulesDir, game.name, file.name),
      "utf8"
    );
  }
}

type Move = { seat: string; intent: ClientIntent };
type SeatViews = Record<string, unknown>;

function toEngineIntent(
  intent: ClientIntent,
  game: GameState,
  seat: string
): ClientIntent {
  if (intent.type !== "move") return intent;
  const salt = state.getViewSalt(game.gameId);
  const resolve = (id: number) => {
    const engineId = viewIds.resolveEngineCardId(id, salt, seat, game);
    assert.notEqual(engineId, null, `card ${id} resolves for ${seat}`);
    return engineId!;
  };
  return {
    ...intent,
    ...(intent.cardId !== undefined ? { cardId: resolve(intent.cardId) } : {}),
    ...(intent.cardIds !== undefined
      ? { cardIds: intent.cardIds.map(resolve) }
      : {}),
  };
}

const isPass = (intent: ClientIntent) =>
  intent.type === "action" && /pass/i.test(intent.action);

/** Plays the game on the server, returning the moves and every seat's views. */
async function playOnServer(rulesId: string) {
  configureGameData(fsGameData);
  const created = tables.createTable(rulesId, SEED);
  assert.ok(created.ok);
  const { gameId } = created;
  const seats = created.state.players.map((player) => player.id);
  const connection = (seat: string) => `parity-${rulesId}-${seat}`;
  for (const seat of seats) {
    presence.enter(connection(seat), { gameId, playerId: seat });
  }
  const views = () => {
    const game = state.projectState(gameId)!;
    const update = projection.projectUpdate(game);
    return Object.fromEntries(
      seats.map((seat) => [
        seat,
        update.forViewer({ gameId, playerId: seat }) as GameView,
      ])
    );
  };

  const moves: Move[] = [];
  const history: SeatViews[] = [];
  for (;;) {
    const game = state.projectState(gameId)!;
    const current = views();
    history.push(
      Object.fromEntries(
        seats.map((seat) => [seat, comparableView(current[seat], game, seat)])
      )
    );
    if (isOver(game) || moves.length >= MAX_MOVES) break;

    const order = [
      ...seats.filter((seat) => seat === game.currentPlayer),
      ...seats.filter((seat) => seat !== game.currentPlayer),
    ];
    const seat = order.find((s) => (current[s].legalIntents ?? []).length > 0);
    if (!seat) break;
    const legal = current[seat].legalIntents!;
    const intent = legal.find((candidate) => !isPass(candidate)) ?? legal[0];
    const outcome = await pipeline.submitIntent(
      intent,
      tableActions.intentAuthorizer(connection(seat))
    );
    assert.ok(outcome.ok, `${rulesId}: ${JSON.stringify(outcome)}`);
    moves.push({ seat, intent: toEngineIntent(intent, game, seat) });
  }
  return { seats, moves, history };
}

/** Replays the moves on the worker's local table and returns the same views. */
async function replayOnWorker(rulesId: string, seats: string[], moves: Move[]) {
  configureGameData(bundledGameData(bundledFiles, bundledRoot));
  const events: Array<{ name: string; payload: unknown }> = [];
  const waiters: Array<() => void> = [];
  const table = createLocalTable((name, payload) => {
    assert.ok(parseServerEvent(name, payload), `${name} passes validation`);
    events.push({ name, payload });
    for (const wake of waiters.splice(0)) wake();
  });
  const next = (names: string[]) => {
    const seen = events.length;
    return new Promise<{ name: string; payload: unknown }>((resolve) => {
      const check = () => {
        const found = events.slice(seen).find((e) => names.includes(e.name));
        if (found) resolve(found);
        else waiters.push(check);
      };
      check();
    });
  };

  const started = next(["game:start:success"]);
  table.command("game:start", [rulesId, SEED]);
  const { gameId } = (await started).payload as { gameId: string };
  const viewOf = async (seat: string) => {
    const shown = next(["game:state"]);
    table.command("game:join", [{ gameId, playerId: seat }]);
    return (await shown).payload as GameView;
  };
  const views = async () => {
    const game = state.projectState(gameId)!;
    const result: SeatViews = {};
    for (const seat of seats) {
      result[seat] = comparableView(await viewOf(seat), game, seat);
    }
    return result;
  };

  const history: SeatViews[] = [await views()];
  for (const { seat, intent } of moves) {
    await viewOf(seat);
    const answered = next(["game:state", "game:error", "game:invalid"]);
    const salt = state.getViewSalt(gameId);
    table.command("game:intent", [
      { ...viewIds.toViewIntent(intent, salt, seat), gameId },
    ]);
    const answer = await answered;
    assert.equal(answer.name, "game:state", JSON.stringify(answer.payload));
    history.push(await views());
  }
  state.closeGame(gameId);
  return history;
}

for (const plugin of ALL_GAME_PLUGINS) {
  test(`${plugin.id}: the server and the worker show every seat the same table`, async () => {
    const server = await playOnServer(plugin.id);
    assert.ok(server.moves.length > 0, "the game makes progress");
    const worker = await replayOnWorker(plugin.id, server.seats, server.moves);
    assert.equal(worker.length, server.history.length);
    server.history.forEach((seatViews, step) => {
      for (const seat of server.seats) {
        assert.deepEqual(
          worker[step][seat],
          seatViews[seat],
          `${plugin.id}: ${seat}'s view after move ${step}`
        );
      }
    });
  });
}

test("the server and the worker refuse the same seat changes the same way", async () => {
  const changes = [
    { seatId: "P1", bot: true },
    { seatId: "P9", bot: true },
    { seatId: "P2", bot: true },
    { seatId: "P1", bot: true },
  ];
  const answer = (outcome: { ok: boolean; message?: unknown }) =>
    outcome.ok ? "changed" : outcome.message;

  configureGameData(fsGameData);
  const created = tables.createTable("crazy-eights", SEED);
  assert.ok(created.ok);
  presence.enter("parity-seat-changes", {
    gameId: created.gameId,
    playerId: "P1",
  });
  const onServer: unknown[] = [];
  for (const change of changes) {
    onServer.push(
      answer(await seating.setBot({ gameId: created.gameId, ...change }))
    );
  }
  tables.closeTable(created.gameId);

  configureGameData(bundledGameData(bundledFiles, bundledRoot));
  const events: Array<{ name: string; payload: unknown }> = [];
  const waiters: Array<() => void> = [];
  const table = createLocalTable((name, payload) => {
    events.push({ name, payload });
    for (const wake of waiters.splice(0)) wake();
  });
  const next = (names: string[]) => {
    const seen = events.length;
    return new Promise<{ name: string; payload: unknown }>((resolve) => {
      const check = () => {
        const found = events.slice(seen).find((e) => names.includes(e.name));
        if (found) resolve(found);
        else waiters.push(check);
      };
      check();
    });
  };
  const started = next(["game:start:success"]);
  table.command("game:start", ["crazy-eights", SEED]);
  const { gameId } = (await started).payload as { gameId: string };
  const joined = next(["game:state"]);
  table.command("game:join", [{ gameId, playerId: "P1" }]);
  await joined;
  const onWorker: unknown[] = [];
  for (const change of changes) {
    const answered = next(["game:error", "game:seats"]);
    table.command("game:set-seat-ai", [{ gameId, ...change }]);
    const { name, payload } = await answered;
    onWorker.push(
      name === "game:error"
        ? (payload as { message: unknown }).message
        : "changed"
    );
  }
  state.closeGame(gameId);

  assert.deepEqual(onServer, [
    { key: "Someone is sitting there, so a bot can't take the seat." },
    { key: "Seat not found" },
    "changed",
    { key: "At least one seat needs a person." },
  ]);
  assert.deepEqual(onWorker, onServer);
});
