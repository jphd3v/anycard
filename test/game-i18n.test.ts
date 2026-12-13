import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TRANSLATED_LANGUAGES } from "../shared/phrase.js";
import {
  appKeys,
  gameIds,
  gameKeys,
  root,
  usesTemplateKey,
} from "./i18n-keys.js";

const app = appKeys();
const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** Games whose text has been made translatable; each brings every table. */
const translated = gameIds().filter((id) =>
  TRANSLATED_LANGUAGES.some((lang) =>
    existsSync(join(root, "rules", id, `${id}.${lang}.json`))
  )
);

for (const id of translated) {
  const impl = join(root, "backend/src/rules/impl", `${id}.ts`);
  // A game's keys the app's tables already translate need no repeating.
  const game = gameKeys(id);
  const keys = [...game].filter((key) => !app.has(key));

  test(`${id} never builds a key at run time from a template`, () => {
    assert.equal(
      existsSync(impl) && usesTemplateKey(readFileSync(impl, "utf8")),
      false
    );
  });

  for (const lang of TRANSLATED_LANGUAGES) {
    test(`${id} in ${lang}: every text, nothing else, placeholders kept`, () => {
      const file = join(root, "rules", id, `${id}.${lang}.json`);
      const table = JSON.parse(readFileSync(file, "utf8")) as Record<
        string,
        string
      >;
      const missing = keys.filter((key) => !(key in table));
      const extra = Object.keys(table).filter((key) => !game.has(key));
      const broken = Object.entries(table).filter(
        ([k, v]) => placeholders(k).join() !== placeholders(v).join()
      );
      assert.deepEqual(
        { missing, extra, broken },
        { missing: [], extra: [], broken: [] }
      );
    });

    test(`${id} has its rules in ${lang}`, () => {
      assert.ok(
        existsSync(join(root, "rules", id, `${id}.rules.${lang}.md`)),
        `rules/${id}/${id}.rules.${lang}.md`
      );
    });
  }
}

// A game's rules say where they come from, so a rule can be checked against
// its source rather than against the code that implements it.
for (const id of gameIds()) {
  for (const suffix of [
    "",
    ...TRANSLATED_LANGUAGES.map((lang) => `.${lang}`),
  ]) {
    const file = join(root, "rules", id, `${id}.rules${suffix}.md`);
    if (!existsSync(file)) continue;
    test(`${id}.rules${suffix}.md links the source its rules follow`, () => {
      assert.match(readFileSync(file, "utf8"), /https?:\/\/\S+/);
    });
  }
}
