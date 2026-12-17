import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { convexTest } from "convex-test";
import schema from "../convex/schema.js";
import { api } from "../convex/_generated/api.js";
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
  "../convex/http.ts": () => import("../convex/http.js"),
  "../convex/schema.ts": () => import("../convex/schema.js"),
};

type Backend = ReturnType<typeof convexTest>;
type Snapshot = {
  view: {
    legalIntents?: ClientIntent[];
    winner: string | null;
    piles: {
      id: string;
      cards: { id: string; rank?: string; faceDown: boolean }[];
    }[];
  };
  changes: { version: number; from: number; viewEvents: unknown[] }[];
  seatId: string | null;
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
  t.finishAllScheduledFunctions(() => mock.timers.runAll(), 1000);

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
