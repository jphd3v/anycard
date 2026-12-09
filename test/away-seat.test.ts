import { test } from "node:test";
import assert from "node:assert/strict";
import "../backend/src/game-data-fs.js";

// Session modules read configuration on import; keep identity off.
process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const state = await import("../backend/src/state.js");
const seatHolders = await import("../backend/src/session/seat-holders.js");
const seating = await import("../backend/src/session/seating.js");
const { createTableHost } =
  await import("../backend/src/session/table-host.js");

// Tests: backend/src/session/away-turns.ts

const AWAY_TURN_MS = 30;
const started: Record<string, string> = {};
const host = createTableHost({
  transport: {
    send: (connectionId, event, payload) => {
      if (event === "game:start:success") {
        started[connectionId] = (payload as { gameId: string }).gameId;
      }
    },
    sendToGame: () => {},
    sendToAll: () => {},
    connectionsIn: async () => [],
    enterRoom: async () => {},
    leaveRoom: () => {},
    isInRoom: () => true,
    closeRoom: () => {},
  },
  identityOf: (connectionId) => ({ userId: null, guestId: connectionId }),
  awayTurnMs: AWAY_TURN_MS,
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (check()) return;
    await pause(10);
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** Two people at a dealt two-seat table: `ann` in P1 and `bob` in P2. */
async function tableForTwo(seed: string) {
  const ann = `ann-${seed}`;
  const bob = `bob-${seed}`;
  await host.command(ann, "game:start", [
    "crazy-eights",
    seed,
    { seatId: "P1" },
  ]);
  const gameId = started[ann];
  assert.ok(gameId, "the game started");
  await host.command(bob, "game:join", [{ gameId, playerId: "P2" }]);
  await until(
    () => Boolean(state.projectState(gameId)?.currentPlayer),
    "the deal"
  );
  return { gameId, ann, bob };
}

const seat = (gameId: string, seatId: string) =>
  state.projectState(gameId)!.players.find((player) => player.id === seatId)!;

test("a turn left waiting by a player who is away goes to a bot, and the seat comes back when they return", async () => {
  const { gameId, ann, bob } = await tableForTwo("AWAY-1");
  const current = state.projectState(gameId)!.currentPlayer!;
  const away = current === "P1" ? ann : bob;
  const moves = state.getEvents(gameId).length;

  host.connectionLost(away);
  await until(() => seat(gameId, current).bot, "a bot in the away seat");
  await until(
    () => state.getEvents(gameId).length > moves,
    "the bot's move for the away seat"
  );
  assert.equal(
    seatHolders.holderOf(gameId, current)?.key,
    `guest:${away}`,
    "the seat stays the away player's"
  );

  await host.command(away, "game:join", [{ gameId, playerId: current }]);
  await until(() => !seat(gameId, current).bot, "the player back in the seat");
});

test("a turn waits for a player who is here", async () => {
  const { gameId } = await tableForTwo("AWAY-2");
  const current = state.projectState(gameId)!.currentPlayer!;
  await pause(AWAY_TURN_MS * 4);
  assert.equal(seat(gameId, current).bot, false);
});

test("anyone at the table may let a bot play for a player who is away", async () => {
  const { gameId, ann, bob } = await tableForTwo("AWAY-3");
  const current = state.projectState(gameId)!.currentPlayer!;
  const other = current === "P1" ? "P2" : "P1";
  const [away, here] = other === "P1" ? [ann, bob] : [bob, ann];

  host.connectionLost(away);
  await host.command(here, "game:set-seat-ai", [
    { gameId, seatId: other, bot: true },
  ]);
  await until(() => seat(gameId, other).bot, "a bot in the away seat");
  assert.equal(seatHolders.holderOf(gameId, other)?.key, `guest:${away}`);

  // Someone else can't take the seat the bot keeps for its holder.
  await host.command(`carol-${gameId}`, "game:join", [
    { gameId, playerId: other },
  ]);
  assert.equal(seat(gameId, other).bot, true);
});

for (const handOverFirst of [false, true]) {
  test(`a player who returns as their turn is handed to a bot keeps their seat (hand-over ${handOverFirst ? "first" : "second"})`, async () => {
    const { gameId, ann, bob } = await tableForTwo(
      `AWAY-RACE-${handOverFirst}`
    );
    const current = state.projectState(gameId)!.currentPlayer!;
    const away = current === "P1" ? ann : bob;
    host.connectionLost(away);

    // The away timer fires in the same moment the player comes back.
    const handOver = () =>
      seating.setBot({ gameId, seatId: current, bot: true });
    const rejoin = () =>
      host.command(away, "game:join", [{ gameId, playerId: current }]);
    await Promise.all(
      handOverFirst ? [handOver(), rejoin()] : [rejoin(), handOver()]
    );
    await pause(AWAY_TURN_MS * 4);

    assert.equal(seat(gameId, current).bot, false, "no bot in their seat");
    assert.equal(state.projectState(gameId)!.currentPlayer, current);
  });
}
