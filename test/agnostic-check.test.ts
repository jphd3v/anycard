import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAgnosticCheck } from "../scripts/check-agnostic.js";

function fixture(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "anycard-agnostic-"));
  const all: Record<string, string> = {
    "scripts/agnostic-config.json": JSON.stringify({
      forbiddenTokens: ["trick", "wild card"],
      cardTerms: ["joker"],
      scanRoots: ["backend/src", "frontend/src", "shared"],
      excludePaths: ["backend/src/rules/impl/"],
    }),
    "rules/gin-rummy/meta.json": "{}",
    "rules/joker/meta.json": "{}",
    "shared/clean.ts": "export const cards = 52;\n",
    "backend/src/engine.ts": "export const engine = 1;\n",
    "frontend/src/app.ts": "export const app = 1;\n",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  try {
    return runAgnosticCheck(root).violations.map(
      (v) => `${v.file}:${v.type}:${v.token ?? ""}`
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("agnostic check finds registered game ids in every spelling", () => {
  assert.deepEqual(
    fixture({
      "frontend/src/a.ts": 'const id = "gin-rummy";\n',
      "frontend/src/deep/b.tsx": "const ginRummy = 1;\nconst x = ginrummy;\n",
    }),
    [
      "frontend/src/a.ts:forbidden-token:gin-rummy",
      "frontend/src/deep/b.tsx:forbidden-token:ginrummy",
      "frontend/src/deep/b.tsx:forbidden-token:ginrummy",
    ]
  );
});

test("agnostic check finds domain terms, phrases and literal rulesId checks", () => {
  assert.deepEqual(
    fixture({
      "shared/a.ts": [
        "const lead = trick;",
        'const label = "Wild card";',
        'if (state.rulesId === "gin-rummy") {}',
        "switch (rulesId) {}",
      ].join("\n"),
    }),
    [
      "shared/a.ts:forbidden-token:trick",
      "shared/a.ts:forbidden-token:wild card",
      "shared/a.ts:forbidden-token:gin-rummy",
      "shared/a.ts:rulesid-switch:",
      "shared/a.ts:rulesid-switch:",
    ]
  );
});

test("agnostic check fails on a scan root that does not exist", () => {
  assert.throws(
    () =>
      fixture({
        "scripts/agnostic-config.json": JSON.stringify({
          forbiddenTokens: [],
          cardTerms: [],
          scanRoots: ["backend/src/engine"],
          excludePaths: [],
        }),
      }),
    /scan root backend\/src\/engine does not exist/
  );
});

test("agnostic check allows card terms, comments, generic rulesId use and game modules", () => {
  assert.deepEqual(
    fixture({
      "frontend/src/card.ts": [
        'if (rank === "JOKER") {}',
        "// a trick in a comment",
        "if (previous.rulesId !== next.rulesId) {}",
      ].join("\n"),
      "backend/src/rules/impl/gin-rummy.ts": "const trick = 1;\n",
      "frontend/src/notes.md": "trick\n",
    }),
    []
  );
});
