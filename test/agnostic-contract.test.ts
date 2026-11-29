import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ALL_GAME_PLUGINS } from "../backend/src/rules/registry.js";
import { loadAndValidateGameConfig } from "../backend/src/game-config.js";
import { GameLayoutSchema } from "../shared/schemas.js";
import { ScenarioSchema } from "./integration/runner/scenario-schema.js";
import { assertCardConservation } from "./integration/runner/invariants.js";
import "../backend/src/game-data-fs.js";

const plugins = ALL_GAME_PLUGINS;
test("registry matches every configured game", () => {
  const configured = fs
    .readdirSync("rules", { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && fs.existsSync(`rules/${entry.name}/meta.json`)
    )
    .map((entry) => entry.name)
    .sort();
  assert.ok(plugins.length > 0);
  assert.deepEqual(plugins.map((plugin) => plugin.id).sort(), configured);
});

for (const plugin of plugins) {
  test(`${plugin.id}: plugin, layouts and regression scenarios`, () => {
    assert.match(plugin.id, /^[a-z0-9-]+$/);
    const meta = JSON.parse(
      fs.readFileSync(`rules/${plugin.id}/meta.json`, "utf8")
    ) as { gameName?: unknown; players?: unknown; tagline?: unknown };
    assert.equal(typeof meta.gameName, "string");
    assert.equal(typeof meta.tagline, "string", "meta.json needs a tagline");
    assert.equal(typeof plugin.ruleModule.validate, "function");
    assert.equal(
      typeof plugin.ruleModule.listLegalIntentsForPlayer,
      "function"
    );
    const state = loadAndValidateGameConfig(plugin.id, "CONTRACT-1");
    // Home groups the game list by meta.json's player count.
    assert.equal(meta.players, state.players.length, "meta.json players");
    assertCardConservation(state, `${plugin.id}: initial configuration`);
    const directory = `rules/${plugin.id}`;
    const files = fs
      .readdirSync(directory)
      .filter((file) => file.includes(".layout-") && file.endsWith(".json"));
    assert.ok(files.includes(`${plugin.id}.layout-landscape.json`));
    for (const file of files) {
      const layout = GameLayoutSchema.parse(
        JSON.parse(fs.readFileSync(path.join(directory, file), "utf8"))
      );
      assert.equal(layout.rulesId, plugin.id, file);
      for (const zone of layout.zones) {
        assert.ok(
          zone.cell.row >= 0 &&
            zone.cell.row + (zone.cell.rowspan ?? 1) <= layout.rows,
          `${file}: row outside layout`
        );
        assert.ok(
          zone.cell.col >= 0 &&
            zone.cell.col + (zone.cell.colspan ?? 1) <= layout.cols,
          `${file}: column outside layout`
        );
        for (const pile of zone.piles)
          assert.ok(state.piles[pile], `${file}: unknown pile ${pile}`);
      }
    }
    const scenarioDir = `test/integration/scenarios/${plugin.id}`;
    const scenarios = fs
      .readdirSync(scenarioDir)
      .filter((file) => file.endsWith(".json") && !file.startsWith("_"))
      .map((file) => {
        const result = ScenarioSchema.safeParse(
          JSON.parse(fs.readFileSync(path.join(scenarioDir, file), "utf8"))
        );
        assert.ok(result.success, `${file}: ${result.error?.message}`);
        assert.equal(result.data.rulesId, plugin.id, file);
        return result.data;
      });
    assert.ok(scenarios.length > 0, `${plugin.id}: missing scenarios`);
    assert.equal(
      new Set(scenarios.map((scenario) => scenario.id)).size,
      scenarios.length,
      "Duplicate scenario IDs"
    );
    assert.ok(
      scenarios.some(
        (scenario) =>
          scenario.mode === "auto" &&
          (!scenario.auto?.stopWhen ||
            (scenario.auto.stopWhen.dealNumberAtLeast ?? 0) >= 2)
      ),
      `${plugin.id}: add an auto scenario reaching a winner or a subsequent deal`
    );
  });
}
