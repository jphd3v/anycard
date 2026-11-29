import { test } from "node:test";
import assert from "node:assert/strict";
import {
  configurationProblems,
  type EnvironmentConfig,
} from "../backend/src/config.js";
import {
  clientAddress,
  createRateLimit,
  isLoopbackAddress,
} from "../backend/src/util/rate-limit.js";

const base: EnvironmentConfig = {
  port: 3000,
  supabaseAutosaveEnabled: false,
  supabaseIdentityEnabled: false,
  finishedGameTtlMs: 1000,
  maxActiveGames: 10,
  familyCode: null,
};

test("a server with sign-in on but its settings missing refuses to start", () => {
  assert.deepEqual(configurationProblems(base), []);
  const problems = configurationProblems({
    ...base,
    supabaseIdentityEnabled: true,
  });
  assert.equal(problems.length, 3);
  assert.ok(problems.some((problem) => problem.includes("SUPABASE_URL")));
  assert.ok(problems.some((problem) => problem.includes("FAMILY_CODE")));
  assert.deepEqual(
    configurationProblems({
      ...base,
      supabaseIdentityEnabled: true,
      supabaseUrl: "https://example.invalid",
      supabaseSecretKey: "secret",
      familyCode: "kotipeli",
    }),
    []
  );
});

test("online saves switched on without their settings refuse to start", () => {
  assert.equal(
    configurationProblems({ ...base, supabaseAutosaveEnabled: true }).length,
    2
  );
});

test("a rate limit counts per key within its window", () => {
  const limit = createRateLimit(2, 1000);
  assert.equal(limit.take("a", 0), true);
  assert.equal(limit.take("a", 10), true);
  assert.equal(limit.take("a", 20), false);
  assert.equal(limit.take("b", 20), true, "keys are counted apart");
  assert.equal(limit.allows("a", 1000), true, "the first event left");
  limit.forget("a");
  assert.equal(limit.take("a", 30), true);
});

test("the client address is the one the nearest proxy saw", () => {
  assert.equal(clientAddress("1.2.3.4, 10.0.0.9", "10.0.0.1"), "10.0.0.9");
  assert.equal(clientAddress(undefined, "10.0.0.1"), "10.0.0.1");
  assert.equal(clientAddress(["9.9.9.9", "8.8.8.8"], undefined), "8.8.8.8");
  assert.equal(clientAddress("", undefined), "unknown");
});

test("only this machine's own addresses skip the per-address limits", () => {
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    assert.ok(isLoopbackAddress(address), address);
  }
  for (const address of ["10.0.0.9", "8.8.8.8", "::ffff:10.0.0.1", "unknown"]) {
    assert.ok(!isLoopbackAddress(address), address);
  }
});
