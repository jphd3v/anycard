import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ClientIntent, GameState, GameView } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const state = await import("../backend/src/state.js");
const tables = await import("../backend/src/session/tables.js");
const pipeline = await import("../backend/src/session/intent-pipeline.js");
const projection = await import("../backend/src/session/viewer-projection.js");
const { projectSeat } = await import("../backend/src/view-projection.js");
const { projectionInputs } =
  await import("../backend/src/projection-inputs.js");
const { GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const { isPileVisibleToPlayer } = await import("../backend/src/visibility.js");

// View card ids are hashes offset past this; engine ids are small indexes.
const MIN_VIEW_CARD_ID = 1_000_000;

async function dealtGame(rulesId: string): Promise<GameState> {
  const created = tables.createTable(rulesId, `PROJECTION-${rulesId}`);
  assert.ok(created.ok);
  const outcome = await pipeline.submitIntent({
    type: "action",
    gameId: created.gameId,
    playerId: created.state.players[0].id,
    action: "start-game",
  });
  assert.ok(outcome.ok, `${rulesId}: start-game is accepted`);
  return state.projectState(created.gameId)!;
}

function intentCardIds(intent: unknown): number[] {
  const move = intent as ClientIntent;
  if (move.type !== "move") return [];
  return move.cardIds ?? (move.cardId !== undefined ? [move.cardId] : []);
}

function assertNoEngineIds(label: string, ids: number[]) {
  for (const id of ids) {
    assert.ok(id >= MIN_VIEW_CARD_ID, `${label}: engine card id ${id} leaked`);
  }
}

test("every viewer sees the playing hand while its controller keeps the move", async () => {
  const scenario = JSON.parse(
    readFileSync(
      "test/integration/scenarios/bridge/bridge-trick-caption.json",
      "utf8"
    )
  ) as { seed: string; intents: ClientIntent[] };
  const created = tables.createTable("bridge", scenario.seed);
  assert.ok(created.ok);
  const moves = scenario.intents.slice(0, 12).map((intent) => ({
    ...intent,
    gameId: created.gameId,
  }));
  const result = await pipeline.replayMoves(created.gameId, moves);
  assert.equal(result.refused, undefined);
  const game = state.projectState(created.gameId)!;
  assert.equal(game.currentPlayer, "N");
  const update = projection.projectUpdate(game);
  for (const player of game.players) {
    const view = update.forViewer({ gameId: game.gameId, playerId: player.id });
    assert.equal(view.currentSeatId, "S");
    assert.equal(view.currentPlayer, "N");
    if (player.id !== "N") assert.equal(view.legalIntents?.length ?? 0, 0);
    assertViewHidesWhatSeatCannotSee(player.id, game, view, player.id);
  }
  state.closeGame(created.gameId);
});

function assertViewHidesWhatSeatCannotSee(
  label: string,
  game: GameState,
  view: GameView,
  viewerId: string
) {
  for (const pile of view.piles) {
    assertNoEngineIds(
      `${label} pile ${pile.id}`,
      pile.cards.map((card) => card.id)
    );
    if (isPileVisibleToPlayer(game.piles[pile.id], viewerId)) continue;
    for (const card of pile.cards) {
      assert.equal(card.rank, undefined, `${label}: rank shown in ${pile.id}`);
      assert.equal(card.suit, undefined, `${label}: suit shown in ${pile.id}`);
    }
  }
}

for (const rulesId of Object.keys(GAME_PLUGINS).sort()) {
  test(`${rulesId}: no viewer sees an engine card id or a hidden card`, async () => {
    const game = await dealtGame(rulesId);
    const update = projection.projectUpdate(game);

    for (const player of game.players) {
      const payload = update.forViewer({
        gameId: game.gameId,
        playerId: player.id,
      });
      assertViewHidesWhatSeatCannotSee(
        `${rulesId} ${player.id}`,
        game,
        payload,
        player.id
      );
      for (const intent of payload.legalIntents ?? []) {
        assertNoEngineIds(
          `${rulesId} ${player.id} legal intent`,
          intentCardIds(intent)
        );
      }

      const seat = projectSeat(game, projectionInputs(game), player.id);
      assertViewHidesWhatSeatCannotSee(
        `${rulesId} AI ${player.id}`,
        game,
        seat.view,
        player.id
      );
      for (const intent of seat.legalIntents) {
        assertNoEngineIds(
          `${rulesId} AI ${player.id} legal intent`,
          intentCardIds(intent)
        );
      }
    }
  });
}

test("a seat's AI sees the same legal actions as a human in the seat", async () => {
  const game = await dealtGame("bridge");
  const current = game.currentPlayer!;
  const human = projection.projectUpdate(game).forViewer({
    gameId: game.gameId,
    playerId: current,
  });
  const ai = projectSeat(game, projectionInputs(game), current).view;
  assert.deepEqual(ai.actions, human.actions);
});

test("each seat carries the game's note on it, and none when it has none", async () => {
  const game = await dealtGame("katko");
  const scored: GameState = {
    ...game,
    rulesState: {
      ...(game.rulesState as object),
      scores: { P1: 2, P2: 0 },
    },
  };
  const { view } = projectSeat(scored, projectionInputs(scored), "P2");
  const status = Object.fromEntries(
    (view.seats ?? []).map((seat) => [seat.seatId, seat.status])
  );
  assert.deepEqual(status, {
    P1: { key: "{n} points", params: { n: 2 } },
    P2: undefined,
  });
});

test("a pile's caption from the rules reaches every seat and does not name it", async () => {
  const game = await dealtGame("katko");
  const pileId = Object.keys(game.piles)[0];
  const captioned: GameState = {
    ...game,
    pileProperties: { [pileId]: { caption: "P1-P2" } },
  };
  for (const player of captioned.players) {
    const { view } = projectSeat(
      captioned,
      projectionInputs(captioned),
      player.id
    );
    const pile = view.piles.find((p) => p.id === pileId);
    assert.equal(pile?.caption, "P1-P2");
    assert.equal(pile?.label, undefined);
  }
});

test("each viewer sees who is at the table: here, away or an open seat, and nothing for bots", async () => {
  const seating = await import("../backend/src/session/seating.js");
  const created = tables.createTable("ristiseiska", "PRESENCE");
  assert.ok(created.ok);
  const { gameId } = created;
  const anna = { userId: "user-anna", userName: "Anna", guestId: null };
  const pekka = { userId: "user-pekka", userName: "Pekka", guestId: null };
  assert.ok(
    seating.takeSeat("anna", { gameId, seatId: "P1", identity: anna }).ok
  );
  assert.ok(
    seating.takeSeat("pekka", { gameId, seatId: "P2", identity: pekka }).ok
  );
  seating.connectionLost("pekka");

  const view = projection
    .projectUpdate(state.projectState(gameId)!)
    .forViewer({ gameId, playerId: "P1", userId: "user-anna" });
  const seat = (id: string) => view.seats?.find((s) => s.seatId === id);
  assert.deepEqual(
    [seat("P1")?.presence, seat("P1")?.ownerLabel],
    ["here", "Anna"]
  );
  assert.deepEqual(
    [seat("P2")?.presence, seat("P2")?.ownerLabel],
    ["away", "Pekka"]
  );

  const third = state.projectState(gameId)!.players[2].id;
  assert.equal(seat(third)?.presence, "open");
  assert.ok((await seating.setBot({ gameId, seatId: third, bot: true })).ok);
  const later = projection
    .projectUpdate(state.projectState(gameId)!)
    .forViewer({ gameId, playerId: "P1", userId: "user-anna" });
  assert.equal(
    later.seats?.find((s) => s.seatId === third)?.presence,
    undefined
  );
});
