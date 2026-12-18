import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { convexTest } from "convex-test";
import schema from "../convex/schema.js";
import { api, internal } from "../convex/_generated/api.js";
import type { ClientIntent } from "../shared/schemas.js";

process.env.FAMILY_CODE = "test-family";

const modules = {
  "../convex/_generated/api.js": () => import("../convex/_generated/api.js"),
  "../convex/_generated/server.js": () =>
    import("../convex/_generated/server.js"),
  "../convex/auth.ts": () => import("../convex/auth.js"),
  "../convex/bots.ts": () => import("../convex/bots.js"),
  "../convex/family.ts": () => import("../convex/family.js"),
  "../convex/games.ts": () => import("../convex/games.js"),
  "../convex/history.ts": () => import("../convex/history.js"),
  "../convex/http.ts": () => import("../convex/http.js"),
  "../convex/lobby.ts": () => import("../convex/lobby.js"),
  "../convex/maintenance.ts": () => import("../convex/maintenance.js"),
  "../convex/presence.ts": () => import("../convex/presence.js"),
  "../convex/schema.ts": () => import("../convex/schema.js"),
  "../convex/turns.ts": () => import("../convex/turns.js"),
};

type Backend = ReturnType<typeof convexTest>;
type Snapshot = {
  view: {
    legalIntents?: ClientIntent[];
    currentPlayer: string | null;
    seats?: { seatId: string; presence?: string; bot: boolean }[];
    winner: string | null;
    piles: {
      id: string;
      cards: { id: string; rank?: string; faceDown: boolean }[];
    }[];
  };
  changes: { version: number; from: number; viewEvents: unknown[] }[];
  seatId: string | null;
  restarts: number;
  notice?: { id: number; message: unknown };
};

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"] }));
afterEach(() => mock.timers.reset());

async function person(t: Backend, name: string) {
  const userId = await t.run((ctx) => ctx.db.insert("users", {}));
  const as = t.withIdentity({ subject: `${userId}|session` });
  await as.mutation(api.family.join, { code: "test-family", name });
  return as;
}

async function snapshot(
  as: ReturnType<Backend["withIdentity"]>,
  gameId: string
) {
  const result = await as.query(api.games.view, { gameId });
  assert.ok(result.ok, JSON.stringify(result));
  return JSON.parse(result.snapshotJson) as Snapshot;
}

const runBots = (t: Backend) =>
  t.finishAllScheduledFunctions(() => {
    mock.timers.runAll();
    // The mock clock can land between milliseconds; the backend's never does.
    mock.timers.setTime(Math.ceil(Date.now()));
  }, 1000);

test("a person and a bot play Briscola to the end", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const { gameId, seatId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "slice",
    bots: true,
  });
  assert.ok(seatId);

  for (let turn = 0; turn < 200; turn++) {
    await runBots(t);
    const { view } = await snapshot(anna, gameId);
    if (view.winner !== null) break;
    const intent = view.legalIntents?.[0];
    assert.ok(intent, "the person has a move whenever the bots stop");
    const outcome = await anna.mutation(api.games.submitIntent, { intent });
    assert.deepEqual(outcome, { ok: true });
  }

  const { view } = await snapshot(anna, gameId);
  assert.notEqual(view.winner, null);
  const moves = await t.run((ctx) => ctx.db.query("moves").collect());
  assert.ok(moves.length > 20);
  assert.deepEqual(
    moves.map((move) => move.seq),
    moves.map((_, index) => index)
  );
});

test("each viewer sees only their own hand", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const ben = await person(t, "Ben");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "hidden",
    seatId: "P1",
  });
  assert.deepEqual(
    await ben.mutation(api.games.join, { gameId, seatId: "P2" }),
    { ok: true }
  );

  const annaView = await snapshot(anna, gameId);
  const benView = await snapshot(ben, gameId);
  assert.equal(annaView.seatId, "P1");
  assert.equal(benView.seatId, "P2");
  const shown = (snap: Snapshot, pileId: string) => {
    const cards =
      snap.view.piles.find((pile) => pile.id === pileId)?.cards ?? [];
    assert.ok(cards.length > 0, `${pileId} has cards`);
    return cards.filter((card) => !card.faceDown || card.rank !== undefined);
  };
  assert.equal(shown(annaView, "P1-hand").length, 3);
  assert.equal(shown(annaView, "P2-hand").length, 0);
  assert.equal(shown(benView, "P2-hand").length, 3);
  assert.equal(shown(benView, "P1-hand").length, 0);

  const stored = JSON.stringify(
    await t.run((ctx) => ctx.db.query("games").collect())
  );
  for (const card of shown(annaView, "P1-hand")) {
    assert.ok(!stored.includes(`"${card.id}"`), "view ids are salted");
  }
});

test("moves out of turn and from outsiders are refused", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const ben = await person(t, "Ben");
  const carl = await person(t, "Carl");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "refuse",
    seatId: "P1",
  });
  await ben.mutation(api.games.join, { gameId, seatId: "P2" });

  const first = await snapshot(anna, gameId);
  const mover = first.view.legalIntents?.length ? anna : ben;
  const waiter = mover === anna ? ben : anna;
  const intent = (await snapshot(mover, gameId)).view.legalIntents![0]!;

  const outsider = await carl.mutation(api.games.submitIntent, { intent });
  assert.equal(outsider.ok, false);
  const impostor = await waiter.mutation(api.games.submitIntent, { intent });
  assert.equal(impostor.ok, false);
  assert.deepEqual(await mover.mutation(api.games.submitIntent, { intent }), {
    ok: true,
  });
  const again = await mover.mutation(api.games.submitIntent, { intent });
  assert.equal(again.ok, false, "a duplicate submit is refused");
});

test("the family code gates every game function", async () => {
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert("users", {}));
  const stranger = t.withIdentity({ subject: `${userId}|session` });
  await assert.rejects(
    stranger.mutation(api.games.start, { rulesId: "briscola" }),
    /family-required/
  );
  assert.deepEqual(
    await stranger.mutation(api.family.join, { code: "wrong", name: "Eve" }),
    { ok: false, reason: "wrong-code" }
  );
  await assert.rejects(
    stranger.mutation(api.games.start, { rulesId: "briscola" }),
    /family-required/
  );
});

test("take-back removes the last person move and the bot replies", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "takeback",
    bots: true,
  });
  const play = async () => {
    await runBots(t);
    const { view } = await snapshot(anna, gameId);
    const intent = view.legalIntents?.[0];
    assert.ok(intent);
    assert.deepEqual(await anna.mutation(api.games.submitIntent, { intent }), {
      ok: true,
    });
    await runBots(t);
  };
  const moveRows = () => t.run((ctx) => ctx.db.query("moves").collect());

  await play();
  const before = await snapshot(anna, gameId);
  const keptMoves = await moveRows();
  await play();
  assert.ok((await moveRows()).length > keptMoves.length);

  assert.deepEqual(await anna.mutation(api.games.takeBack, { gameId }), {
    ok: true,
  });
  await runBots(t);
  const after = await snapshot(anna, gameId);
  assert.deepEqual(
    (await moveRows()).map((move) => move.intentJson),
    keptMoves.map((move) => move.intentJson)
  );
  assert.equal(after.restarts, before.restarts + 1);
  assert.deepEqual(after.view.legalIntents, before.view.legalIntents);
});

test("reset deals again, from the same seed or a new one", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const ben = await person(t, "Ben");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "reset",
    seatId: "P1",
  });
  await ben.mutation(api.games.join, { gameId, seatId: "P2" });
  const hand = async () =>
    JSON.stringify(
      (await snapshot(anna, gameId)).view.piles.find(
        (pile) => pile.id === "P1-hand"
      )?.cards
    );
  const playOnce = async () => {
    for (const as of [anna, ben]) {
      const intent = (await snapshot(as, gameId)).view.legalIntents?.[0];
      if (intent) {
        await as.mutation(api.games.submitIntent, { intent });
        return;
      }
    }
    assert.fail("someone can move");
  };
  const dealt = await hand();
  await playOnce();
  assert.notEqual(await hand(), dealt);

  assert.deepEqual(await ben.mutation(api.games.reset, { gameId }), {
    ok: true,
  });
  assert.equal(await hand(), "[]", "a reset waits for the deal");
  assert.equal(
    (await t.run((ctx) => ctx.db.query("moves").collect())).length,
    0
  );
  await playOnce();
  assert.equal(await hand(), dealt, "the same seed deals the same cards");

  assert.deepEqual(
    await anna.mutation(api.games.reset, { gameId, seed: "other" }),
    { ok: true }
  );
  await playOnce();
  assert.notEqual(await hand(), dealt);
  const game = await t.run((ctx) => ctx.db.query("games").first());
  assert.equal(game?.seed, "OTHER");
  assert.equal(game?.restarts, 2);

  const refused = await anna.mutation(api.games.reset, {
    gameId,
    seed: "x".repeat(65),
  });
  assert.equal(refused.ok, false);
});

test("people away from the table can't reset or take back", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const carl = await person(t, "Carl");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "outsider",
    bots: true,
  });
  for (const outcome of [
    await carl.mutation(api.games.reset, { gameId }),
    await carl.mutation(api.games.takeBack, { gameId }),
  ]) {
    assert.equal(outcome.ok, false);
  }
  const noMove = await anna.mutation(api.games.takeBack, { gameId });
  assert.equal(noMove.ok, false);
});

test("a turn waiting for someone away goes to a bot until they are back", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const ben = await person(t, "Ben");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "away",
    seatId: "P1",
  });
  await ben.mutation(api.games.join, { gameId, seatId: "P2" });
  await anna.mutation(api.presence.heartbeat, { sessionId: "a", gameId });
  await ben.mutation(api.presence.heartbeat, { sessionId: "b", gameId });
  const presence = async (seatId: string) =>
    (await snapshot(anna, gameId)).view.seats?.find(
      (seat) => seat.seatId === seatId
    );
  assert.equal((await presence("P2"))?.presence, "here");
  const online = async () =>
    (await anna.query(api.family.people, {}))
      .filter((p) => p.online)
      .map((p) => p.name);
  assert.deepEqual(await online(), ["Anna", "Ben"]);

  // Anna plays if she leads, so the turn is Ben's.
  const lead = (await snapshot(anna, gameId)).view.legalIntents?.[0];
  if (lead) await anna.mutation(api.games.submitIntent, { intent: lead });
  assert.equal((await snapshot(anna, gameId)).view.currentPlayer, "P2");

  await ben.mutation(api.presence.disconnect, { sessionId: "b" });
  assert.equal((await presence("P2"))?.presence, "away");
  assert.deepEqual(await online(), ["Anna"]);
  const benPerson = (await anna.query(api.family.people, {})).find(
    (p) => p.name === "Ben"
  );
  assert.ok(benPerson?.lastSeenAt);

  mock.timers.tick(59_000);
  await t.finishInProgressScheduledFunctions();
  assert.equal((await presence("P2"))?.bot, false, "the turn waits a minute");
  await anna.mutation(api.presence.heartbeat, { sessionId: "a", gameId });

  mock.timers.tick(2_000);
  await t.finishInProgressScheduledFunctions();
  const handed = await snapshot(anna, gameId);
  assert.equal((await presence("P2"))?.bot, true);
  assert.ok(handed.notice, "everyone at the table hears of it");
  mock.timers.tick(1_000);
  await t.finishInProgressScheduledFunctions();
  assert.notEqual(
    (await snapshot(anna, gameId)).view.currentPlayer,
    "P2",
    "the bot played Ben's turn"
  );

  assert.deepEqual(
    await ben.mutation(api.games.join, { gameId, seatId: "P2" }),
    { ok: true }
  );
  await ben.mutation(api.presence.heartbeat, { sessionId: "b2", gameId });
  const back = await presence("P2");
  assert.equal(back?.bot, false);
  assert.equal(back?.presence, "here");
});

test("an app that stops sending heartbeats is gone after a while", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const ben = await person(t, "Ben");
  await ben.mutation(api.presence.heartbeat, { sessionId: "b" });
  const benOnline = async () =>
    (await anna.query(api.family.people, {})).find((p) => p.name === "Ben")
      ?.online;
  assert.equal(await benOnline(), true);
  await assert.rejects(
    anna.mutation(api.presence.heartbeat, { sessionId: "b" }),
    /someone else/
  );

  for (let beat = 0; beat < 4; beat++) {
    mock.timers.tick(30_000);
    await t.finishInProgressScheduledFunctions();
    await ben.mutation(api.presence.heartbeat, { sessionId: "b" });
  }
  assert.equal(await benOnline(), true, "heartbeats keep the app here");

  mock.timers.tick(80_000);
  await t.finishInProgressScheduledFunctions();
  assert.equal(await benOnline(), false);
});

test("Home lists open tables to the family and each person's own games", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const ben = await person(t, "Ben");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "lobby",
    seatId: "P1",
  });

  const open = await ben.query(api.lobby.openTables, {});
  assert.equal(open.length, 1);
  assert.equal(open[0].gameId, gameId);
  assert.deepEqual(
    open[0].seats.map((seat) => [seat.seatId, seat.holder, seat.isBot]),
    [
      ["P1", "Anna", false],
      ["P2", null, false],
    ]
  );
  assert.deepEqual(
    (await anna.query(api.lobby.myGames, {})).map((game) => [
      game.status,
      game.numOccupiedSeats,
    ]),
    [["waiting", 1]]
  );
  assert.deepEqual(await ben.query(api.lobby.myGames, {}), []);

  await ben.mutation(api.games.join, { gameId, seatId: "P2" });
  assert.deepEqual(await ben.query(api.lobby.openTables, {}), []);
  const [mine] = await ben.query(api.lobby.myGames, {});
  assert.equal(mine.numOccupiedSeats, 2);

  const outsider = t.withIdentity({
    subject: `${await t.run((ctx) => ctx.db.insert("users", {}))}|session`,
  });
  assert.deepEqual(await outsider.query(api.lobby.openTables, {}), []);
  assert.deepEqual(await outsider.query(api.lobby.myGames, {}), []);

  const annaId = await anna.query(api.family.me, {});
  assert.ok(
    (await anna.query(api.family.people, {})).some(
      (p) => p.id === annaId && p.name === "Anna"
    ),
    "people are listed by the id the caller knows as their own"
  );
});

test("moves don't rewrite Home's summary of a game", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "quiet",
    bots: true,
  });
  await runBots(t);
  const summary = () =>
    t.run((ctx) =>
      ctx.db
        .query("tables")
        .withIndex("by_game", (q) => q.eq("gameId", gameId as never))
        .unique()
    );
  const before = await summary();
  const { view } = await snapshot(anna, gameId);
  const intent = view.legalIntents?.[0];
  assert.ok(intent);
  await anna.mutation(api.games.submitIntent, { intent });
  await runBots(t);
  const after = await summary();
  assert.equal(after?.phase, "playing");
  assert.equal(after?.updatedAt, before?.updatedAt);
});

test("the log and the save come from the moves, for people at the table", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const ben = await person(t, "Ben");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "history",
    bots: true,
  });
  await runBots(t);
  const { view } = await snapshot(anna, gameId);
  const intent = view.legalIntents?.[0];
  assert.ok(intent);
  await anna.mutation(api.games.submitIntent, { intent });
  await runBots(t);

  const log = await anna.query(api.history.log, { gameId });
  assert.ok(log.ok);
  assert.ok(log.entries.length > 0);

  const save = await anna.query(api.history.exportSave, { gameId });
  assert.equal(save?.format, 1);
  assert.equal(save?.rulesId, "briscola");
  assert.equal(save?.seed, "HISTORY");
  assert.deepEqual(save?.moves[0], {
    type: "action",
    playerId: "P1",
    action: "start-game",
  });
  assert.equal(save?.finished, false);

  assert.deepEqual(await ben.query(api.history.log, { gameId }), {
    ok: false,
    message: "You are not joined to this game",
  });
  assert.equal(await ben.query(api.history.exportSave, { gameId }), null);
});

async function playSomeMoves(t: Backend, name: string, moves: number) {
  const anna = await person(t, name);
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: `rebuild-${name}`,
    bots: true,
  });
  for (let turn = 0; turn < moves; turn++) {
    await runBots(t);
    const { view } = await snapshot(anna, gameId);
    const intent = view.legalIntents?.[0];
    assert.ok(intent);
    await anna.mutation(api.games.submitIntent, { intent });
  }
  await runBots(t);
  return { anna, gameId };
}

test("a rebuild leaves a game the rules replay as before alone", async () => {
  const t = convexTest(schema, modules);
  const { anna, gameId } = await playSomeMoves(t, "Anna", 3);
  const before = await snapshot(anna, gameId);
  const id = (await t.run((ctx) => ctx.db.query("games").first()))!._id;

  assert.equal(
    await t.mutation(internal.maintenance.rebuildGame, { gameId: id }),
    "unchanged"
  );
  assert.deepEqual(await snapshot(anna, gameId), before);
});

test("a move the rules now refuse cuts the game and keeps the full record", async () => {
  const t = convexTest(schema, modules);
  const { anna, gameId } = await playSomeMoves(t, "Anna", 3);
  const game = (await t.run((ctx) => ctx.db.query("games").first()))!;
  const stored = await t.run((ctx) =>
    ctx.db
      .query("moves")
      .withIndex("by_game_seq", (q) => q.eq("gameId", game._id))
      .collect()
  );
  const bad = stored.at(-1)!;
  await t.run((ctx) =>
    ctx.db.patch(bad._id, {
      intentJson: JSON.stringify({
        type: "action",
        gameId: "x",
        playerId: "P1",
        action: "no-such-action",
      }),
    })
  );

  assert.equal(
    await t.mutation(internal.maintenance.rebuildGame, { gameId: game._id }),
    "cut"
  );
  const after = await t.run(async (ctx) => ({
    game: await ctx.db.get(game._id),
    moves: await ctx.db
      .query("moves")
      .withIndex("by_game_seq", (q) => q.eq("gameId", game._id))
      .collect(),
    kept: await ctx.db.query("keptGames").collect(),
  }));
  assert.equal(after.moves.length, stored.length - 1);
  assert.equal(after.game?.moveCount, stored.length - 1);
  assert.equal(after.kept.length, 1);
  const save = JSON.parse(after.kept[0].saveJson);
  assert.equal(save.moves.length, stored.length);
  assert.equal(save.seed, game.seed);
  assert.ok((await snapshot(anna, gameId)).view);
});

test("only old tables nobody started are cleared", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const { gameId: stale } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "stale",
    seatId: "P1",
  });
  const { gameId: played } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "played",
    bots: true,
  });
  const { view } = await snapshot(anna, played);
  await anna.mutation(api.games.submitIntent, {
    intent: view.legalIntents![0],
  });
  await runBots(t);
  const days = (n: number) => n * 24 * 60 * 60 * 1000;
  mock.timers.tick(days(8));
  const { gameId: fresh } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "fresh",
    seatId: "P1",
  });
  await t.run(async (ctx) => {
    for (const id of [stale, played]) {
      const row = await ctx.db
        .query("tables")
        .withIndex("by_game", (q) => q.eq("gameId", id as never))
        .unique();
      await ctx.db.patch(row!._id, { updatedAt: Date.now() - days(8) });
    }
  });

  await t.mutation(internal.maintenance.clearStaleTables, {});
  const left = await t.run(async (ctx) =>
    (await ctx.db.query("games").collect()).map((g) => g._id as string)
  );
  assert.ok(!left.includes(stale));
  assert.ok(left.includes(fresh));
  assert.ok(left.includes(played), "a game with moves is history, kept");
});

const FIXTURES = "test/fixtures/saves";
const fixtureFiles = readdirSync(FIXTURES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((entry) =>
    readdirSync(`${FIXTURES}/${entry.name}`).map(
      (file) => `${FIXTURES}/${entry.name}/${file}`
    )
  );

for (const file of fixtureFiles) {
  test(`${file} replays on Convex as it was recorded`, async () => {
    const fixture = JSON.parse(readFileSync(file, "utf8")) as {
      save: {
        rulesId: string;
        seed: string;
        bots: string[];
        moves: Record<string, unknown>[];
      };
      applied: number;
      final: {
        piles: Record<string, string[]>;
        currentPlayer: string | null;
        winner: string | null;
        rulesState: unknown;
      };
    };
    const { save } = fixture;
    const t = convexTest(schema, modules);
    const anna = await person(t, "Anna");
    await anna.mutation(api.games.start, {
      rulesId: save.rulesId,
      seed: save.seed,
      bots: true,
    });
    const game = (await t.run((ctx) => ctx.db.query("games").first()))!;
    await t.run(async (ctx) => {
      const state = JSON.parse(game.stateJson);
      for (const player of state.players) {
        player.bot = save.bots.includes(player.id);
      }
      await ctx.db.patch(game._id, { stateJson: JSON.stringify(state) });
      for (const [seq, move] of save.moves.entries()) {
        await ctx.db.insert("moves", {
          gameId: game._id,
          seq,
          intentJson: JSON.stringify({ ...move, gameId: "x" }),
          turnNumber: 0,
          at: Date.now(),
        });
      }
      await ctx.db.patch(game._id, { moveCount: save.moves.length });
    });

    const outcome = await t.mutation(internal.maintenance.rebuildGame, {
      gameId: game._id,
    });
    assert.equal(outcome, "rebuilt", "every recorded move still applies");
    const after = (await t.run((ctx) => ctx.db.get(game._id)))!;
    assert.equal(after.moveCount, fixture.applied);
    const state = JSON.parse(after.stateJson);
    assert.deepEqual(
      JSON.parse(
        JSON.stringify({
          piles: Object.fromEntries(
            Object.entries(
              state.piles as Record<string, { cardIds: string[] }>
            ).map(([id, pile]) => [id, pile.cardIds])
          ),
          currentPlayer: state.currentPlayer,
          winner: state.winner,
          rulesState: state.rulesState ?? null,
        })
      ),
      fixture.final
    );
  });
}

const rulesIds = readdirSync(FIXTURES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

for (const rulesId of rulesIds) {
  test(`${rulesId}: a person plays on against bots`, async () => {
    const t = convexTest(schema, modules);
    const anna = await person(t, "Anna");
    const { gameId } = await anna.mutation(api.games.start, {
      rulesId,
      seed: "smoke",
      bots: true,
    });
    let played = 0;
    for (let turn = 0; turn < 20; turn++) {
      await runBots(t);
      const { view } = await snapshot(anna, gameId);
      const intent = view.legalIntents?.[0];
      if (view.winner !== null || !intent) break;
      const outcome = await anna.mutation(api.games.submitIntent, { intent });
      assert.deepEqual(outcome, { ok: true }, JSON.stringify(intent));
      played += 1;
    }
    assert.ok(played > 1, "the person gets turns after the bots play");
    const game = (await t.run((ctx) => ctx.db.query("games").first()))!;
    assert.ok(!game.stateJson.includes("fatal-error"));
    assert.ok(!game.recentJson.includes("fatal-error"));
  });
}

test("a move sent twice at once is applied once", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "twice",
    bots: true,
  });
  const { view } = await snapshot(anna, gameId);
  const intent = view.legalIntents![0];
  const results = await Promise.all([
    anna.mutation(api.games.submitIntent, { intent }),
    anna.mutation(api.games.submitIntent, { intent }),
  ]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  const moves = await t.run((ctx) => ctx.db.query("moves").collect());
  assert.equal(moves.length, 1);
});

test("a bot turn scheduled before a change does nothing once it runs", async () => {
  const t = convexTest(schema, modules);
  const anna = await person(t, "Anna");
  const { gameId } = await anna.mutation(api.games.start, {
    rulesId: "briscola",
    seed: "stale",
    bots: true,
  });
  const { view } = await snapshot(anna, gameId);
  await anna.mutation(api.games.submitIntent, {
    intent: view.legalIntents![0],
  });
  const game = (await t.run((ctx) => ctx.db.query("games").first()))!;
  const before = game.stateJson;
  await t.mutation(internal.bots.play, {
    gameId: game._id,
    revision: game.revision - 1,
  });
  const after = (await t.run((ctx) => ctx.db.get(game._id)))!;
  assert.equal(after.stateJson, before);
  assert.equal(after.revision, game.revision);
});
