import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FAMILY_REQUIRED,
  createTablePolicy,
  needsFamily,
} from "../backend/src/session/table-policy.js";

test("every game command needs a family member except asking what a game is", () => {
  assert.equal(needsFamily("game:start"), true);
  assert.equal(needsFamily("game:intent"), true);
  assert.equal(needsFamily("game:get-log"), true);
  assert.equal(needsFamily("game:definition"), false);
  assert.equal(needsFamily("family:join"), false);
  assert.equal(needsFamily("auth:refresh"), false);
  assert.equal(needsFamily(undefined), false);
  assert.equal(FAMILY_REQUIRED.channel, "error");
  assert.equal(FAMILY_REQUIRED.code, "family-required");
});

test("a connection flooding events is refused with an error", () => {
  const policy = createTablePolicy();
  for (let i = 0; i < 60; i += 1) assert.equal(policy.takeEvent("a"), null);
  const refusal = policy.takeEvent("a");
  assert.equal(refusal?.channel, "error");
  assert.equal(policy.takeEvent("b"), null);
});

test("moves are limited per connection and the refusal is a status, not an error", () => {
  const policy = createTablePolicy();
  for (let i = 0; i < 10; i += 1) {
    assert.equal(policy.takeCommand("game:intent", "a", "1.2.3.4"), null);
  }
  assert.equal(
    policy.takeCommand("game:intent", "a", "1.2.3.4")?.channel,
    "status"
  );
  assert.equal(policy.takeCommand("game:intent", "b", "1.2.3.4"), null);
});

test("a connection starts a few games a minute, and an address a few more", () => {
  const policy = createTablePolicy();
  for (let i = 0; i < 5; i += 1) {
    assert.equal(policy.takeCommand("game:start", "a", "9.9.9.9"), null);
  }
  assert.equal(
    policy.takeCommand("game:start", "a", "9.9.9.9")?.channel,
    "error"
  );

  const crowded = createTablePolicy();
  let refused = 0;
  for (let i = 0; i < 25; i += 1) {
    if (crowded.takeCommand("game:start", `c${i}`, "9.9.9.9")) refused += 1;
  }
  assert.equal(refused, 5);
});

test("the machine's own address is not limited per address", () => {
  const policy = createTablePolicy();
  for (let i = 0; i < 25; i += 1) {
    assert.equal(policy.takeCommand("game:start", `c${i}`, "127.0.0.1"), null);
  }
});

test("restarts are limited, other commands are not", () => {
  const policy = createTablePolicy();
  for (let i = 0; i < 10; i += 1) {
    assert.equal(policy.takeCommand("game:reset", "a", "1.1.1.1"), null);
  }
  assert.equal(
    policy.takeCommand("game:reset", "a", "1.1.1.1")?.channel,
    "error"
  );
  assert.equal(
    policy.takeCommand("game:reset-seed", "a", "1.1.1.1")?.channel,
    "error"
  );
  assert.equal(policy.takeCommand("game:watch", "a", "1.1.1.1"), null);
});

test("a connection that has gone starts afresh", () => {
  const policy = createTablePolicy();
  for (let i = 0; i < 5; i += 1)
    policy.takeCommand("game:start", "a", "127.0.0.1");
  assert.ok(policy.takeCommand("game:start", "a", "127.0.0.1"));
  policy.forget("a");
  assert.equal(policy.takeCommand("game:start", "a", "127.0.0.1"), null);
});
