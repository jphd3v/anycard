import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { Linter } from "eslint";
import { pluginBoundaries } from "../scripts/eslint-boundaries.js";
import { ScenarioSchema } from "./integration/runner/scenario-schema.js";

test("architecture checks reject static, dynamic and re-exported plugin dependencies", () => {
  const linter = new Linter();
  const config = [
    {
      files: ["**/*.ts"],
      plugins: { local: { rules: { boundary: pluginBoundaries } } },
      rules: { "local/boundary": "error" as const },
    },
  ];
  for (const code of [
    'import { rules } from "./canasta.js";',
    'export * from "./canasta.js";',
    'import("./canasta.js");',
    'require("./canasta.js");',
    'import("../registry.js");',
  ]) {
    const messages = linter.verify(code, config, {
      filename: "backend/src/rules/impl/bridge.ts",
    });
    assert.equal(
      messages.filter((message) => message.ruleId === "local/boundary").length,
      1,
      code
    );
  }
  for (const [filename, code] of [
    [
      "backend/src/rules/registry.ts",
      'import { rules } from "./impl/bridge.js";',
    ],
    [
      "backend/src/rules/impl/bridge.ts",
      'import { helper } from "../util/dealing.js";',
    ],
    [
      "frontend/src/main.ts",
      'import { schema } from "../../shared/schemas.js";',
    ],
  ])
    assert.deepEqual(linter.verify(code, config, { filename }), []);
  for (const filename of ["frontend/src/main.ts", "shared/main.ts"]) {
    const target = filename.startsWith("frontend")
      ? "../../backend/src/state.js"
      : "../backend/src/state.js";
    assert.equal(
      linter.verify(`import "${target}";`, config, { filename }).length,
      1
    );
  }
});

test("vendored anti-slop rules fail real CLI invocations on unsafe patterns", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "anycard-lint-"));
  const fixture = path.join(directory, "fixture.ts");
  try {
    for (const [source, rule] of [
      [
        "const result = input as unknown as string;",
        "no-chained-type-assertions",
      ],
      [
        "const result = [1, 2].reduce((acc, item) => acc.concat([item]), [] as number[]);",
        "no-reduce-accumulator-copy",
      ],
      [
        "const result = [1, 2].reduce((acc, item) => [...acc, item], [] as number[]);",
        "no-accumulating-spread",
      ],
    ]) {
      fs.writeFileSync(fixture, source);
      const result = spawnSync(
        process.execPath,
        ["node_modules/oxlint/bin/oxlint", "-c", "oxlint.config.ts", fixture],
        { encoding: "utf8" }
      );
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stdout + result.stderr, new RegExp(rule));
    }
    fs.writeFileSync(
      fixture,
      "const result = [1, 2].reduce((acc, item) => { acc.push(item); return acc; }, [] as number[]);"
    );
    const result = spawnSync(
      process.execPath,
      ["node_modules/oxlint/bin/oxlint", "-c", "oxlint.config.ts", fixture],
      { encoding: "utf8" }
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

test("scenario schema rejects ignored settings and misspelled assertions", () => {
  const base = {
    id: "fixture",
    rulesId: "bridge",
    seed: "SEED",
    mode: "auto",
    auto: { maxMoves: 100 },
  };
  assert.ok(ScenarioSchema.safeParse(base).success);
  for (const fixture of [
    { ...base, seed: undefined },
    { ...base, auto: 100 },
    { ...base, auto: { maxMoves: 0 } },
    { ...base, auto: { maxMoves: 100, stopWhen: { dealNumerAtLeast: 2 } } },
    { ...base, expect: { winer: "P1" } },
    { ...base, intents: [] },
    { ...base, mode: "scripted", auto: undefined, intents: [] },
  ])
    assert.equal(
      ScenarioSchema.safeParse(fixture).success,
      false,
      JSON.stringify(fixture)
    );
});

test("integration selection fails on missing or empty paths", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "anycard-empty-"));
  try {
    for (const selection of [directory, path.join(directory, "missing")]) {
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", "test/integration/runner/run.ts", selection],
        { encoding: "utf8", timeout: 10000 }
      );
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /no scenarios found|path not found/);
    }
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
});

test("engine core rejects platform modules, globals and server modules", async () => {
  const { ESLint } = await import("eslint");
  const eslint = new ESLint();
  const code = [
    'import { readFileSync } from "node:fs";',
    'import { touch } from "./session/presence.js";',
    "export const mode = process.env.MODE ?? String(readFileSync) + touch;",
    'console.log("x");',
  ].join("\n");
  const ruleIds = async (filePath: string) => {
    const [result] = await eslint.lintText(code, { filePath });
    return new Set(result.messages.map((message) => message.ruleId));
  };
  const core = await ruleIds("backend/src/intent-step.ts");
  for (const rule of [
    "no-restricted-imports",
    "no-restricted-globals",
    "no-console",
  ])
    assert.ok(core.has(rule), rule);
  const server = await ruleIds("backend/src/session/tables.ts");
  assert.ok(!server.has("no-restricted-globals"));
  assert.ok(!server.has("no-console"));
});
