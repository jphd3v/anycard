import { existsSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GameDefinitionAckSchema,
  GamesListAckSchema,
} from "../shared/schemas.js";
import { ALL_GAME_PLUGINS } from "../backend/src/rules/registry.js";
import {
  listGames,
  loadGameDefinition,
} from "../backend/src/game-definitions.js";
import "../backend/src/game-data-fs.js";

test("the game list matches its schema and names every game", () => {
  const ack = GamesListAckSchema.parse({ games: listGames() });
  assert.deepEqual(
    ack.games.map((game) => game.id),
    ALL_GAME_PLUGINS.map((plugin) => plugin.id)
  );
});

test("every game's definition matches its schema", () => {
  for (const plugin of ALL_GAME_PLUGINS) {
    const ack = GameDefinitionAckSchema.parse(loadGameDefinition(plugin.id));
    assert.equal(ack.ok, true, plugin.id);
    if (!ack.ok) continue;
    assert.equal(ack.meta.rulesId, plugin.id);
    assert.equal(ack.layouts.landscape.rulesId, plugin.id);
  }
});

test("an unknown game gets a refusal, not an exception", () => {
  const ack = GameDefinitionAckSchema.parse(loadGameDefinition("no-such-game"));
  assert.equal(ack.ok, false);
});

test("a definition names the seats in order and the partners", () => {
  const bridge = loadGameDefinition("bridge");
  assert.ok(bridge.ok);
  assert.deepEqual(
    bridge.seats.map((seat) => seat.id),
    ["N", "E", "S", "W"]
  );
  assert.deepEqual(bridge.teams, [
    ["N", "S"],
    ["E", "W"],
  ]);
  const briscola = loadGameDefinition("briscola");
  assert.ok(briscola.ok);
  assert.deepEqual(briscola.teams, []);
});

test("every game is one of the types Home filters by", () => {
  const types = ["Trick-taking", "Rummy", "Capture", "Shedding", "Other"];
  for (const game of listGames()) {
    assert.ok(
      types.includes(game.category ?? ""),
      `${game.id}: category "${game.category}" is not one of ${types.join(", ")}`
    );
  }
});

test("every game has its preview for Home (npm run previews)", () => {
  for (const game of listGames()) {
    assert.ok(
      existsSync(`rules/${game.id}/preview.jpg`),
      `${game.id}: no rules/${game.id}/preview.jpg; run npm run previews -- ${game.id}`
    );
  }
});
