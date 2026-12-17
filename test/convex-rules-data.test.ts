import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { ALL_GAME_PLUGINS } from "../backend/src/rules/registry.js";
import { fsGameData } from "../backend/src/game-data-fs.js";

test("the Convex rules data holds every game's server files as on disk", async () => {
  execFileSync("node", ["scripts/convex-rules.mjs"]);
  const { RULES_FILES } =
    await import("../rules/convexRulesFiles.generated.js");
  for (const { id } of ALL_GAME_PLUGINS) {
    for (const fileName of [
      `${id}.initial-state.json`,
      "meta.json",
      `${id}.layout-landscape.json`,
    ]) {
      const onDisk = fsGameData.readFile(id, fileName);
      const bundled = RULES_FILES[`${id}/${fileName}`];
      if (fileName === "meta.json" || fileName.endsWith("initial-state.json"))
        assert.ok(onDisk, `${id}/${fileName} exists`);
      assert.deepEqual(
        bundled === undefined ? undefined : JSON.parse(bundled),
        onDisk === undefined ? undefined : JSON.parse(onDisk),
        `${id}/${fileName}`
      );
    }
  }
});
