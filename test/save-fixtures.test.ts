import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SavedGameSchema } from "../shared/schemas.js";
import "../backend/src/game-data-fs.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";
const { ALL_GAME_PLUGINS } = await import("../backend/src/rules/registry.js");
const { replayFixture, SAVE_FIXTURES_DIR } = await import("./save-fixtures.js");
type SaveFixture = import("./save-fixtures.js").SaveFixture;

/**
 * Every game replays its recorded saves exactly as it did when they were
 * recorded. A failure means old games would now replay differently: decide
 * how they replay (docs/adr/0006), don't re-record the fixture.
 */

for (const plugin of ALL_GAME_PLUGINS) {
  test(`${plugin.id}: recorded saves replay every move to the same game`, async () => {
    const dir = `${SAVE_FIXTURES_DIR}/${plugin.id}`;
    const files = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((file) => file.endsWith(".json"))
      : [];
    assert.ok(
      files.length > 0,
      `${plugin.id}: record a save fixture with npm run fixtures:record -- ${plugin.id}`
    );
    for (const file of files) {
      const fixture = JSON.parse(
        fs.readFileSync(`${dir}/${file}`, "utf8")
      ) as SaveFixture;
      const save = SavedGameSchema.parse(fixture.save);
      assert.equal(save.rulesId, plugin.id, file);
      const replayed = await replayFixture(save);
      assert.equal(replayed.refused, undefined, `${file}: a move is refused`);
      assert.equal(replayed.applied, fixture.applied, `${file}: moves applied`);
      assert.deepEqual(replayed.final, fixture.final, `${file}: final state`);
    }
  });
}
