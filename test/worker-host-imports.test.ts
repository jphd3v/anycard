import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The offline worker runs the Table host the server runs, with Kept games,
 * the AI scheduler, the game store and game definitions. Walk their runtime
 * imports and fail if any reaches a platform module or a server-only module
 * (the socket adapter, identity, persistence, or reading rules/ from disk).
 * Type-only imports are erased, so they are skipped.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const entries = [
  "frontend/src/worker/localTable.ts",
  "frontend/src/worker/saveStore.ts",
  "backend/src/session/table-host.ts",
  "backend/src/session/kept-games.ts",
  "backend/src/session/intent-pipeline.ts",
  "backend/src/ai/ai-scheduler.ts",
  "backend/src/state.ts",
  "backend/src/game-config.ts",
  "backend/src/game-definitions.ts",
];
const forbiddenPackages =
  /^(node:|fs$|path$|url$|os$|http$|https$|crypto$|socket\.io|express$|cors$|dotenv$|@supabase\/)/;
const serverModules =
  /^backend\/src\/(index|socket|config|build-info|game-data-fs|util\/rules-path|identity\/.*|persistence\/.*)\.ts$/;
const importPattern =
  /(?:^|[;\n])\s*(import|export)\s+(type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?["']([^"']+)["']/g;

function runtimeImports(file: string): string[] {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const specifiers: string[] = [];
  for (const match of source.matchAll(importPattern)) {
    if (match[2]) continue;
    specifiers.push(match[3]);
  }
  return specifiers;
}

test("the worker's engine modules import no platform or server module", () => {
  const seen = new Set<string>();
  const problems: string[] = [];
  const queue = entries.map((file) => ({ file, from: "(entry)" }));
  while (queue.length > 0) {
    const { file, from } = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (serverModules.test(file)) {
      problems.push(`${from} imports server module ${file}`);
      continue;
    }
    for (const specifier of runtimeImports(file)) {
      if (!specifier.startsWith(".")) {
        if (forbiddenPackages.test(specifier)) {
          problems.push(`${file} imports ${specifier}`);
        }
        continue;
      }
      const target = path
        .relative(root, path.resolve(root, path.dirname(file), specifier))
        .split(path.sep)
        .join("/")
        .replace(/\.js$/, ".ts")
        .replace(/^(?!.*\.tsx?$)(.*)$/, "$1.ts");
      queue.push({ file: target, from: file });
    }
  }
  assert.ok(seen.size > entries.length, "the walk follows imports");
  assert.deepEqual(problems, []);
});
