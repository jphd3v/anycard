import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkFamilyRequest,
  createFamily,
  type FamilyStore,
} from "../backend/src/identity/family.js";

function memoryStore(): FamilyStore & {
  names: Map<string, string>;
  seen: Map<string, string>;
} {
  const names = new Map<string, string>();
  const seen = new Map<string, string>();
  return {
    names,
    seen,
    listMembers: async () =>
      [...names].map(([id, name]) => ({
        id,
        name,
        lastSeenAt: seen.get(id) ?? null,
      })),
    markSeen: async (userId, at) => {
      seen.set(userId, at.toISOString());
    },
    isMember: async (userId) => names.has(userId),
    addMember: async (userId, name) => {
      const taken = [...names].some(
        ([id, other]) =>
          id !== userId && other.toLowerCase() === name.toLowerCase()
      );
      if (taken) return "name-taken";
      names.set(userId, name);
      return "ok";
    },
  };
}

test("joining needs the family code and a name, then the member is known", async () => {
  const store = memoryStore();
  const family = createFamily(store, "kotipeli");

  assert.deepEqual(await family.join(null, "kotipeli", "Ada"), {
    ok: false,
    reason: "not-signed-in",
  });
  assert.deepEqual(await family.join("u1", "kotipel", "Ada"), {
    ok: false,
    reason: "wrong-code",
  });
  assert.deepEqual(await family.join("u1", "kotipeli", "   "), {
    ok: false,
    reason: "bad-name",
  });
  assert.equal(await family.isMember("u1"), false);

  assert.deepEqual(await family.join("u1", " kotipeli ", "  Ada "), {
    ok: true,
  });
  assert.equal(store.names.get("u1"), "Ada");
  assert.equal(await family.isMember("u1"), true);

  assert.deepEqual(await family.join("u2", "kotipeli", "ada"), {
    ok: false,
    reason: "name-taken",
  });
});

test("without a family code configured nobody can join", async () => {
  const family = createFamily(memoryStore(), null);
  assert.deepEqual(await family.join("u1", "", "Ada"), {
    ok: false,
    reason: "unavailable",
  });
  assert.equal(await family.isMember(null), false);
});

test("a member is online while any of their connections is, and is seen when they come and go", async () => {
  const store = memoryStore();
  const family = createFamily(store, "kotipeli");
  await family.join("u1", "kotipeli", "Ada");
  await family.join("u2", "kotipeli", "Bea");
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 12, minute));

  assert.equal(await family.connected("u1", "c1", at(0)), true);
  assert.equal(
    await family.connected("u1", "c2", at(1)),
    false,
    "already online"
  );
  assert.deepEqual(await family.people(), [
    { id: "u1", name: "Ada", online: true, lastSeenAt: at(0).toISOString() },
    { id: "u2", name: "Bea", online: false, lastSeenAt: null },
  ]);

  assert.equal(
    await family.disconnected("c1", at(5)),
    false,
    "c2 is still open"
  );
  assert.equal(await family.disconnected("c2", at(9)), true);
  assert.equal(await family.disconnected("c2", at(9)), false, "only once");
  assert.deepEqual((await family.people())[0], {
    id: "u1",
    name: "Ada",
    online: false,
    lastSeenAt: at(9).toISOString(),
  });
});

const tokens: Record<string, string> = {
  "token-member": "member",
  "token-outsider": "outsider",
};
const requestDeps = {
  verify: async (token: string) =>
    tokens[token] ? { userId: tokens[token] } : null,
  isMember: async (userId: string) => userId === "member",
};

test("a family-only request needs a member's sign-in token", async () => {
  assert.equal(
    await checkFamilyRequest("Bearer token-member", requestDeps),
    200
  );
  assert.equal(
    await checkFamilyRequest("bearer  token-member ", requestDeps),
    200
  );
});

test("a family-only request without a valid token is unauthenticated", async () => {
  assert.equal(await checkFamilyRequest(undefined, requestDeps), 401);
  assert.equal(await checkFamilyRequest("token-member", requestDeps), 401);
  assert.equal(await checkFamilyRequest("Bearer ", requestDeps), 401);
  assert.equal(await checkFamilyRequest("Bearer forged", requestDeps), 401);
});

test("a signed-in outsider is refused family-only requests", async () => {
  assert.equal(
    await checkFamilyRequest("Bearer token-outsider", requestDeps),
    403
  );
});

test("after five wrong codes in ten minutes an account must wait, even with the right one", async () => {
  const family = createFamily(memoryStore(), "kotipeli");
  const start = new Date("2026-11-14T20:00:00Z");
  const after = (minutes: number) =>
    new Date(start.getTime() + minutes * 60_000);
  for (let i = 0; i < 5; i += 1) {
    assert.deepEqual(await family.join("u1", "guess", "Ada", after(i)), {
      ok: false,
      reason: "wrong-code",
    });
  }
  assert.deepEqual(await family.join("u1", "kotipeli", "Ada", after(5)), {
    ok: false,
    reason: "too-many-tries",
  });
  // Another account is not held back by u1's guesses.
  assert.deepEqual(await family.join("u2", "kotipeli", "Bea", after(5)), {
    ok: true,
  });
  // Ten minutes after the first guess, one try is free again.
  assert.deepEqual(await family.join("u1", "kotipeli", "Ada", after(10)), {
    ok: true,
  });
});

test("fresh accounts from one address share its limit of wrong codes", async () => {
  const family = createFamily(memoryStore(), "kotipeli");
  const at = new Date("2026-11-14T20:00:00Z");
  for (let i = 0; i < 10; i += 1) {
    const ack = await family.join(`fresh-${i}`, "guess", "X", at, "10.0.0.1");
    assert.equal(ack.ok ? "ok" : ack.reason, "wrong-code");
  }
  assert.deepEqual(
    await family.join("fresh-10", "kotipeli", "Ada", at, "10.0.0.1"),
    { ok: false, reason: "too-many-tries" }
  );
  assert.deepEqual(
    await family.join("home", "kotipeli", "Bea", at, "10.0.0.2"),
    { ok: true }
  );
});

test("wrong codes from everywhere stop joining for everyone, longer each time", async () => {
  const family = createFamily(memoryStore(), "kotipeli");
  const start = new Date("2026-11-14T20:00:00Z").getTime();
  const at = (seconds: number) => new Date(start + seconds * 1000);
  const guessFromEverywhere = async (seconds: number) => {
    for (let i = 0; i < 20; i += 1) {
      await family.join(
        `a${seconds}-${i}`,
        "guess",
        "X",
        at(seconds),
        `ip${i}`
      );
    }
  };
  const tryRight = (seconds: number) =>
    family.join(`member-${seconds}`, "kotipeli", "Ada", at(seconds), "home");

  await guessFromEverywhere(0);
  assert.deepEqual(await tryRight(59), {
    ok: false,
    reason: "too-many-tries",
  });
  // The first stop lasts a minute; the next one two.
  await guessFromEverywhere(60);
  assert.deepEqual(await tryRight(179), {
    ok: false,
    reason: "too-many-tries",
  });
  assert.deepEqual(await tryRight(180), { ok: true });
});
