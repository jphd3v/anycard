import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkIdentityTables,
  verifySupabaseAccessToken,
} from "../backend/src/identity/supabase-identity.js";

type LookupResult = {
  data: { user: { id: string; email?: string; is_anonymous?: boolean } | null };
  error: unknown;
};

function lookup(result: LookupResult) {
  const seen: string[] = [];
  return {
    seen,
    client: {
      auth: {
        getUser: async (token: string) => {
          seen.push(token);
          return result;
        },
      },
    },
  };
}

test("a signed-in user is accepted with their email", async () => {
  const { client, seen } = lookup({
    data: {
      user: { id: "u1", email: "mummo@example.com", is_anonymous: false },
    },
    error: null,
  });
  assert.deepEqual(await verifySupabaseAccessToken("  token  ", client), {
    userId: "u1",
    email: "mummo@example.com",
  });
  assert.deepEqual(seen, ["token"]);
});

test("an anonymous user from another app in the same project is refused", async () => {
  const { client } = lookup({
    data: { user: { id: "anon", is_anonymous: true } },
    error: null,
  });
  assert.equal(await verifySupabaseAccessToken("token", client), null);
});

test("an invalid or empty token is refused", async () => {
  const invalid = lookup({
    data: { user: null },
    error: new Error("invalid JWT"),
  });
  assert.equal(await verifySupabaseAccessToken("token", invalid.client), null);
  const empty = lookup({ data: { user: { id: "u1" } }, error: null });
  assert.equal(await verifySupabaseAccessToken("   ", empty.client), null);
  assert.deepEqual(empty.seen, []);
});

function tables(missing: string[]) {
  return {
    schema: (schema: string) => ({
      from: (table: string) => ({
        select: () => ({
          limit: async () => ({
            error:
              schema === "anycard" && !missing.includes(table)
                ? null
                : { message: `relation "${schema}.${table}" does not exist` },
          }),
        }),
      }),
    }),
  };
}

test("sign-in starts when every anycard table it uses is there", async () => {
  await checkIdentityTables(tables([]));
});

test("sign-in refuses to start without a table, naming each missing one", async () => {
  await assert.rejects(
    checkIdentityTables(tables(["games", "game_players"])),
    (error: Error) =>
      error.message.includes("anycard.games") &&
      error.message.includes("anycard.game_players") &&
      !error.message.includes("anycard.players") &&
      error.message.includes("migrations")
  );
});
