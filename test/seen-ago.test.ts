import { test } from "node:test";
import assert from "node:assert/strict";
import {
  seenAgo,
  seenAgoShort,
} from "../frontend/src/components/Home/seenAgo.js";
import { setLanguage, type Language } from "../frontend/src/i18n/index.js";

test("last seen reads as the largest whole unit", () => {
  const now = Date.UTC(2026, 10, 1, 12, 0);
  const before = (ms: number) => new Date(now - ms).toISOString();
  assert.equal(seenAgo(before(20 * 1000), now), "just now");
  assert.equal(seenAgo(before(5 * 60 * 1000), now), "5 minutes ago");
  assert.equal(seenAgo(before(3 * 60 * 60 * 1000), now), "3 hours ago");
  assert.equal(seenAgo(before(26 * 60 * 60 * 1000), now), "yesterday");
  assert.equal(seenAgo(before(-60 * 1000), now), "just now", "clock skew");
});

test("the short form stays a few letters in every language", () => {
  const now = Date.UTC(2026, 10, 1, 12, 0);
  const minute = 60 * 1000;
  const day = 24 * 60 * minute;
  const ages = [20 * 1000, 5 * minute, 3 * 60 * minute, 6 * day, 20 * day];
  const short = (language: Language) => {
    setLanguage(language);
    const texts = ages.map((ms) =>
      seenAgoShort(new Date(now - ms).toISOString(), now)
    );
    setLanguage("en");
    return texts;
  };
  assert.deepEqual(short("en"), ["now", "5m", "3h", "6d", "2w"]);
  assert.deepEqual(short("fi"), ["nyt", "5min", "3t", "6pv", "2vk"]);
  assert.deepEqual(short("es"), ["ahora", "5min", "3h", "6d", "2sem"]);
  assert.deepEqual(short("it"), ["ora", "5min", "3h", "6gg", "2sett."]);
});
