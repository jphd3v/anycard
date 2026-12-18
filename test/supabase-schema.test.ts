import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Tests: backend/src/persistence/online-saves.ts

/**
 * The Supabase project may be shared with other apps, so AnyCard keeps to
 * its own schema: the server names `anycard` on every table it reaches,
 * and the migrations leave every such table there, none in `public`.
 */

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

const tableUses = sourceFiles("backend/src").flatMap((file) => {
  const text = fs.readFileSync(file, "utf8");
  return [
    ...text.matchAll(/((?:\.schema\("(\w+)"\)\s*)?)\.from\("(\w+)"\)/g),
  ].map((match) => ({ file, schema: match[2], table: match[3] }));
});

test("the server reaches only tables in the anycard schema", () => {
  assert.ok(tableUses.length > 0, "the server reaches some tables");
  const elsewhere = tableUses
    .filter((use) => use.schema !== "anycard")
    .map((use) => `${use.file}: ${use.table} in ${use.schema ?? "public"}`);
  assert.deepEqual(elsewhere, []);
});

test("every table the server reaches ends up in anycard after the migrations", () => {
  const dir = "supabase/migrations";
  const sql = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => fs.readFileSync(path.join(dir, name), "utf8").toLowerCase())
    .join("\n");
  const schemaOf = new Map<string, string>();
  for (const match of sql.matchAll(
    /create table (?:if not exists )?(\w+)\.(\w+)|alter table (\w+)\.(\w+) set schema (\w+)|drop table (?:if exists )?(\w+)\.(\w+)/g
  )) {
    if (match[1]) schemaOf.set(match[2], match[1]);
    else if (match[3]) schemaOf.set(match[4], match[5]);
    else schemaOf.delete(match[7]);
  }
  for (const { table } of tableUses) {
    assert.equal(schemaOf.get(table), "anycard", `${table} lives in anycard`);
  }
  const inPublic = [...schemaOf].filter(([, schema]) => schema === "public");
  assert.deepEqual(inPublic, [], "nothing of AnyCard's is left in public");
});
