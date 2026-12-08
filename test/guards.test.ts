import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { withoutGitVariables } from "./git-env.js";

const script = path.resolve("scripts/check-guards.mjs");

const baseline: Record<string, string> = {
  "package.json": JSON.stringify({
    scripts: {
      lint: "eslint . --max-warnings 0 && oxlint --deny-warnings",
      semgrep: "semgrep scan --config auto --error",
      verify: "node scripts/verify.mjs",
    },
  }),
  "playwright.config.ts":
    'export default { forbidOnly: true, retries: 0, trace: "retain-on-failure" };\n',
  "scripts/check-rules-coverage.mjs":
    'const t = process.env.RULES_COVERAGE_THRESHOLD ?? "90";\n',
  "lighthouserc.cjs": `module.exports = { ci: { assert: { assertions: {
  "color-contrast": "error",
  "categories:accessibility": ["warn", { minScore: 0.95 }],
  "resource-summary:script:size": ["error", { maxNumericValue: 400000 }],
} } } };
`,
  "eslint.config.js":
    'const engineCoreFiles = [\n  "src/a.ts",\n  "src/b.ts",\n];\nconst platformBoundEngineFiles = [\n  "src/b.ts",\n];\nexport default [{ rules: { eqeqeq: "error" } }];\n',
  "supabase/migrations/001_init.sql":
    "create table games (id text);\ncreate function public.touch() returns int as $$ select 1 $$ language sql;\n",
  "backend/src/engine.ts": "export const engine = 1;\n",
  "src/a.ts": "export const a = 1;\n",
  "test/engine.test.ts":
    'import { engine } from "../backend/src/engine.js";\nvoid engine;\n',
  "test/engine-loaded.test.ts":
    'const { engine } = await import("../backend/src/engine.js");\nvoid engine;\n',
  "rules/demo/meta.json": "{}\n",
  "test/integration/scenarios/demo/basic.json": "{}\n",
  "test/fixtures/saves/demo/FIXTURE-demo-1.json": '{ "applied": 2 }\n',
  "scripts/verify.mjs":
    'const steps = [\n  ["guard", "x"],\n  [\n    "test:ui-smoke",\n    "y",\n  ],\n];\n',
  "scripts/agnostic-config.json": JSON.stringify({
    forbiddenTokens: ["trick"],
    cardTerms: [],
    scanRoots: ["frontend/src"],
    excludePaths: [],
  }),
  "README.md": "# Demo\n",
};

function repo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anycard-guard-"));
  for (const [file, text] of Object.entries(baseline)) write(dir, file, text);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", ".");
  git(
    dir,
    "-c",
    "user.email=t@t",
    "-c",
    "user.name=t",
    "commit",
    "-qm",
    "base"
  );
  return dir;
}

function write(dir: string, file: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}

function edit(dir: string, file: string, from: string, to: string): void {
  const text = fs.readFileSync(path.join(dir, file), "utf8");
  assert.ok(text.includes(from), `${file} contains ${from}`);
  write(dir, file, text.replace(from, to));
}

function git(dir: string, ...args: string[]): void {
  const result = spawnSync("git", args, {
    cwd: dir,
    encoding: "utf8",
    env: withoutGitVariables(),
  });
  assert.equal(result.status, 0, result.stderr);
}

function guard(dir: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...withoutGitVariables(), GUARD_BASE: "" },
  });
  return { ok: result.status === 0, output: result.stdout + result.stderr };
}

function assertFails(change: (dir: string) => void, expected: RegExp): void {
  const dir = repo();
  try {
    change(dir);
    const result = guard(dir);
    assert.equal(result.ok, false, result.output);
    assert.match(result.output, expected);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function assertPasses(change: (dir: string) => void): void {
  const dir = repo();
  try {
    change(dir);
    const result = guard(dir);
    assert.equal(result.ok, true, result.output);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const appendTo = (file: string, text: string) => (dir: string) =>
  fs.appendFileSync(path.join(dir, file), text);

test("guard passes ordinary changes and prose that names markers", () => {
  assertPasses(appendTo("backend/src/engine.ts", "export const next = 2;\n"));
  assertPasses(appendTo("README.md", "TODO lists are not implemented here.\n"));
});

test("guard rejects suppressions, skipped tests and unfinished work", () => {
  for (const [file, line, expected] of [
    [
      "backend/src/engine.ts",
      "// eslint-disable-next-line\n",
      /lint suppression/,
    ],
    ["backend/src/engine.ts", "// @ts-ignore\n", /type-check suppression/],
    ["backend/src/engine.ts", "// TODO later\n", /unfinished-work marker/],
    ["backend/src/engine.ts", 'throw new Error("not implemented");\n', /stub/],
    [
      "test/engine.test.ts",
      'test.only("x", () => {});\n',
      /skipped or focused/,
    ],
    [
      "test/engine.test.ts",
      'test.fixme("x", () => {});\n',
      /skipped or focused/,
    ],
    [
      "test/engine.test.ts",
      'test("x", { skip: true }, () => {});\n',
      /skipped/,
    ],
  ] as const)
    assertFails(appendTo(file, line), expected);
});

test("guard rejects deleted tests unless what they test goes too", () => {
  const remove =
    (...files: string[]) =>
    (dir: string) => {
      for (const file of files) fs.rmSync(path.join(dir, file));
    };
  assertFails(remove("test/engine.test.ts"), /test deleted/);
  assertPasses(remove("test/engine.test.ts", "backend/src/engine.ts"));
  assertFails(remove("test/engine-loaded.test.ts"), /test deleted/);
  assertPasses(remove("test/engine-loaded.test.ts", "backend/src/engine.ts"));
  assertFails(
    remove("test/integration/scenarios/demo/basic.json"),
    /test deleted/
  );
  assertPasses(
    remove("test/integration/scenarios/demo/basic.json", "rules/demo/meta.json")
  );
});

test("guard lets a browser spec go with the module its Tests line names", () => {
  const spec = "test/ui-smoke/engine.spec.ts";
  const withSpec = (header: string) => {
    const dir = repo();
    write(
      dir,
      spec,
      `${header}\nimport { page } from "./helpers";\nvoid page;\n`
    );
    git(dir, "add", ".");
    git(
      dir,
      "-c",
      "user.email=t@t",
      "-c",
      "user.name=t",
      "commit",
      "-qm",
      "spec"
    );
    return dir;
  };
  const check = (
    header: string,
    removed: string[],
    expectOk: boolean
  ): void => {
    const dir = withSpec(header);
    try {
      for (const file of removed) fs.rmSync(path.join(dir, file));
      const result = guard(dir);
      assert.equal(result.ok, expectOk, result.output);
      if (!expectOk) assert.match(result.output, /test deleted/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  check(
    "// Tests: backend/src/engine.ts",
    [spec, "backend/src/engine.ts"],
    true
  );
  check("// Tests: backend/src/engine.ts", [spec], false);
  check("// Tests: test/engine.test.ts", [spec, "test/engine.test.ts"], false);
  check(
    "// Covers: backend/src/engine.ts",
    [spec, "backend/src/engine.ts"],
    false
  );
});

test("guard rejects edited migrations and unmarked risky new ones", () => {
  assertFails(
    appendTo(
      "supabase/migrations/001_init.sql",
      "alter table games add x int;\n"
    ),
    /existing migration was changed/
  );
  const migration = (sql: string) => (dir: string) =>
    write(dir, "supabase/migrations/002_next.sql", sql);
  assertFails(migration("drop table games;\n"), /lose data/);
  assertPasses(migration("drop table games; -- breaking-ok: fresh schema\n"));
  assertPasses(migration("create table players (id text);\n"));
  assertFails(
    migration(
      "create or replace function public.touch() returns int as $$ select 2 $$ language sql;\n"
    ),
    /lose data/
  );
});

test("guard rejects edited or deleted save fixtures unless their game is removed", () => {
  const fixture = "test/fixtures/saves/demo/FIXTURE-demo-1.json";
  const remove = (file: string) => (dir: string) =>
    fs.rmSync(path.join(dir, file));
  assertFails(
    (dir) => edit(dir, fixture, '"applied": 2', '"applied": 3'),
    /save fixture was changed or deleted/
  );
  assertFails(remove(fixture), /save fixture was changed or deleted/);
  assertFails((dir) => {
    write(dir, "test/fixtures/saves/demo/moved.json", '{ "applied": 2 }\n');
    remove(fixture)(dir);
  }, /save fixture was changed or deleted/);
  assertPasses((dir) =>
    write(dir, "test/fixtures/saves/demo/FIXTURE-demo-2.json", "{}\n")
  );
  const adr = "docs/adr/0006-games-are-kept-and-replayed.md";
  assertPasses((dir) => {
    edit(dir, fixture, '"applied": 2', '"applied": 3');
    write(dir, adr, "- 2026-12-08 demo: a fixed rule changes old deals.\n");
  });
  assertFails((dir) => {
    edit(dir, fixture, '"applied": 2', '"applied": 3');
    write(dir, adr, "- 2026-12-08 other: a fixed rule changes old deals.\n");
  }, /save fixture was changed or deleted/);
  assertPasses((dir) => {
    remove(fixture)(dir);
    remove("rules/demo/meta.json")(dir);
    remove("test/integration/scenarios/demo/basic.json")(dir);
  });
});

test("guard rejects weakened lint rules and strictness settings", () => {
  assertFails(
    (dir) => edit(dir, "eslint.config.js", 'eqeqeq: "error"', 'eqeqeq: "off"'),
    /lint rule turned off/
  );
  assertFails(
    (dir) => edit(dir, "package.json", "--max-warnings 0", "--max-warnings 5"),
    /--max-warnings 0 was removed/
  );
  assertFails(
    (dir) => edit(dir, "package.json", " --error", ""),
    /semgrep --error/
  );
  assertFails(
    (dir) => edit(dir, "playwright.config.ts", "retries: 0", "retries: 2"),
    /retries: 0/
  );
  assertFails(
    (dir) =>
      edit(
        dir,
        "playwright.config.ts",
        "forbidOnly: true",
        "forbidOnly: false"
      ),
    /forbidOnly/
  );
  assertFails(
    (dir) => edit(dir, "playwright.config.ts", '"retain-on-failure"', '"off"'),
    /failure traces/
  );
});

test("guard rejects removed verify steps and a bypassed driver", () => {
  assertFails(
    (dir) => edit(dir, "scripts/verify.mjs", '  ["guard", "x"],\n', ""),
    /verify step guard removed/
  );
  assertFails(
    (dir) => edit(dir, "scripts/verify.mjs", '"test:ui-smoke"', '"other"'),
    /verify step test:ui-smoke removed/
  );
  assertFails(
    (dir) =>
      edit(dir, "package.json", "node scripts/verify.mjs", "npm run lint"),
    /verify driver was removed/
  );
});

test("guard rejects a weakened game-agnostic check", () => {
  const config = "scripts/agnostic-config.json";
  assertFails(
    (dir) => edit(dir, config, '["trick"]', "[]"),
    /forbiddenTokens lost trick/
  );
  assertFails(
    (dir) =>
      edit(dir, config, '"scanRoots":["frontend/src"]', '"scanRoots":[]'),
    /scanRoots lost frontend\/src/
  );
  assertFails(
    (dir) => edit(dir, config, '"cardTerms":[]', '"cardTerms":["trick"]'),
    /cardTerms gained exemption trick/
  );
  assertFails(
    (dir) =>
      edit(dir, config, '"excludePaths":[]', '"excludePaths":["frontend/"]'),
    /excludePaths gained exemption/
  );
  assertPasses((dir) => edit(dir, config, '["trick"]', '["trick","meld"]'));
});

test("guard keeps the platform-free engine boundary from shrinking", () => {
  assertFails(
    (dir) => edit(dir, "eslint.config.js", '  "src/a.ts",\n', ""),
    /engineCoreFiles lost src\/a.ts/
  );
  assertPasses((dir) => {
    fs.rmSync(path.join(dir, "src/a.ts"));
    edit(dir, "eslint.config.js", '  "src/a.ts",\n', "");
  });
  assertFails(
    (dir) =>
      edit(
        dir,
        "eslint.config.js",
        '[\n  "src/b.ts",\n];',
        '[\n  "src/b.ts",\n  "src/a.ts",\n];'
      ),
    /platformBoundEngineFiles gained src\/a.ts/
  );
  assertPasses((dir) =>
    edit(dir, "eslint.config.js", '[\n  "src/b.ts",\n];', "[];")
  );
});

test("guard rejects lowered coverage and Lighthouse thresholds", () => {
  const coverage = "scripts/check-rules-coverage.mjs";
  assertFails(
    (dir) => edit(dir, coverage, '"90"', '"80"'),
    /lowered from 90 to 80/
  );
  assertPasses((dir) => edit(dir, coverage, '"90"', '"95"'));
  const lighthouse = "lighthouserc.cjs";
  assertFails(
    (dir) =>
      edit(
        dir,
        lighthouse,
        '"color-contrast": "error"',
        '"color-contrast": "warn"'
      ),
    /color-contrast lowered from error to warn/
  );
  assertFails(
    (dir) => edit(dir, lighthouse, '"color-contrast": "error",\n', ""),
    /color-contrast removed/
  );
  assertFails(
    (dir) => edit(dir, lighthouse, "minScore: 0.95", "minScore: 0.9"),
    /minScore lowered/
  );
  assertFails(
    (dir) =>
      edit(
        dir,
        lighthouse,
        "maxNumericValue: 400000",
        "maxNumericValue: 500000"
      ),
    /maxNumericValue raised/
  );
  assertPasses((dir) => edit(dir, lighthouse, "minScore: 0.95", "minScore: 1"));
});

test("guard --staged checks only what is being committed", () => {
  const dir = repo();
  try {
    fs.appendFileSync(path.join(dir, "backend/src/engine.ts"), "// TODO\n");
    assert.equal(guard(dir, "--staged").ok, true);
    git(dir, "add", "backend/src/engine.ts");
    const result = guard(dir, "--staged");
    assert.equal(result.ok, false, result.output);
    assert.match(result.output, /staged diff/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
