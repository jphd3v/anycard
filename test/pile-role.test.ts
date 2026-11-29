import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../backend/src/game-config.js");
const { ALL_GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const { pileRole } = await import("../backend/src/pile-role.js");

configureGameData(fsGameData);

test("a pile without a role gets the usual one for its owner and visibility", () => {
  const role = (
    ownerId: string | null,
    visibility: "public" | "owner" | "hidden"
  ) => pileRole({ ownerId, visibility });
  assert.equal(role("P1", "owner"), "hand");
  assert.equal(role("P1", "public"), "laid");
  assert.equal(role("P1", "hidden"), "tableau");
  assert.equal(role(null, "public"), "play");
  assert.equal(role(null, "hidden"), "stock");
  assert.equal(
    pileRole({ ownerId: null, visibility: "hidden", role: "won" }),
    "won"
  );
});

for (const plugin of ALL_GAME_PLUGINS) {
  test(`${plugin.id}: piles keep their roles, every seat has a hand, and teams name its seats`, () => {
    const state = loadAndValidateGameConfig(plugin.id, "PILE-ROLES");
    const seats = new Set(state.players.map((player) => player.id));
    const file = JSON.parse(
      fs.readFileSync(
        `rules/${plugin.id}/${plugin.id}.initial-state.json`,
        "utf8"
      )
    ) as { piles: Record<string, { role?: string; team?: string[] }> };
    for (const [id, pile] of Object.entries(file.piles)) {
      assert.equal(state.piles[id].role, pile.role, `${id} keeps its role`);
      assert.deepEqual(state.piles[id].team, pile.team, `${id} keeps its team`);
    }
    for (const seat of seats) {
      const hands = Object.values(state.piles).filter(
        (pile) => pile.ownerId === seat && pileRole(pile) === "hand"
      );
      assert.ok(hands.length > 0, `${seat} has a hand`);
    }
    for (const pile of Object.values(state.piles)) {
      for (const seat of pile.team ?? []) {
        assert.ok(
          seats.has(seat),
          `${pile.id}'s team seat ${seat} plays this game`
        );
      }
      if (pile.team) {
        assert.equal(pile.ownerId, null, `${pile.id} has a team, not an owner`);
      }
    }
    for (const team of state.teams ?? []) {
      for (const seat of team) {
        assert.ok(seats.has(seat), `team seat ${seat} plays this game`);
      }
    }
  });
}
