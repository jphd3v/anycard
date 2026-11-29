import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView } from "../shared/schemas.js";
import {
  chooseGameScreen,
  summarizeGame,
} from "../frontend/src/session/gameScreen.js";

function view(options: {
  gameId?: string;
  hasDealt?: boolean;
  metadata?: Record<string, string>;
}): GameView {
  return {
    gameId: options.gameId ?? "g1",
    rulesId: "durak",
    rulesState: { hasDealt: options.hasDealt ?? false },
    metadata: options.metadata,
  } as GameView;
}

const base = {
  gameId: "g1",
  playerId: "P1",
  view: null,
  seatsGameId: null,
};

test("entering a game loads until its seats or its view arrive", () => {
  assert.equal(chooseGameScreen(base).loading, true);
  assert.equal(chooseGameScreen({ ...base, seatsGameId: "g1" }).loading, false);
  assert.equal(chooseGameScreen({ ...base, seatsGameId: "g0" }).loading, true);
  assert.equal(
    chooseGameScreen({ ...base, playerId: null, view: view({}) }).loading,
    false
  );
});

test("without a seat the free seats show; a seated player is at the table, also while it waits", () => {
  assert.equal(
    chooseGameScreen({ ...base, playerId: null, view: view({}) }).joinSheet,
    true
  );
  assert.deepEqual(chooseGameScreen({ ...base, view: view({}) }), {
    joinSheet: false,
    loading: false,
    returning: false,
  });
  assert.deepEqual(
    chooseGameScreen({ ...base, view: view({ hasDealt: true }) }),
    { joinSheet: false, loading: false, returning: false }
  );
  assert.deepEqual(chooseGameScreen({ ...base, gameId: null }), {
    joinSheet: false,
    loading: false,
    returning: false,
  });
});

test("the game summary prefers the view's metadata over the lobby listing", () => {
  const summary = summarizeGame({
    gameId: "g1",
    view: view({ metadata: { seed: "S-VIEW", savePersistedAt: "t1" } }),
    activeGames: [
      {
        gameId: "g1",
        persistence: { persistedAt: "t0" },
      },
    ],
    gameSeed: "S-ROOM",
  });
  assert.equal(summary.seed, "S-VIEW");
  assert.equal(summary.savePersistedAt, "t1");

  const fromListing = summarizeGame({
    gameId: "g1",
    view: null,
    activeGames: [],
    gameSeed: "S-ROOM",
  });
  assert.equal(fromListing.seed, "S-ROOM");
});
