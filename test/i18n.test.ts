import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setLanguage, t, TRANSLATIONS } from "../frontend/src/i18n/index.js";
import { appKeys, appSources, usesTemplateKey } from "./i18n-keys.js";

const code = appSources().map((file) => readFileSync(file, "utf8"));

/** Every text passed to `t` or `phrase` as a literal: the keys each language must have. */
const keys = appKeys();

const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("finds the keys in the code", () => {
  assert.ok(keys.has("Play with my family"));
  assert.ok(keys.has("It's not your turn yet."));
});

test("never builds a key at run time from a template", () => {
  assert.deepEqual(code.filter(usesTemplateKey), []);
});

for (const [language, table] of Object.entries(TRANSLATIONS)) {
  test(`${language} translates every key and nothing else`, () => {
    const missing = [...keys].filter((k) => !(k in table));
    const extra = Object.keys(table).filter((k) => !keys.has(k));
    assert.deepEqual({ missing, extra }, { missing: [], extra: [] });
  });

  test(`${language} keeps every placeholder`, () => {
    const broken = Object.entries(table).filter(
      ([k, v]) => placeholders(k).join() !== placeholders(v).join()
    );
    assert.deepEqual(broken, []);
  });
}

test("fills placeholders and falls back to English", () => {
  setLanguage("en");
  assert.equal(t("{n} cards", { n: 3 }), "3 cards");
  setLanguage("fi");
  assert.equal(t("not a key"), "not a key");
  setLanguage("en");
});
