import { test } from "node:test";
import assert from "node:assert/strict";
import { getFunctionName } from "convex/server";
import { convexApi } from "../frontend/src/connection/convexApi.js";

process.env.FAMILY_CODE = "test-family";

const modules: Record<string, () => Promise<Record<string, unknown>>> = {
  family: () => import("../convex/family.js"),
  games: () => import("../convex/games.js"),
  history: () => import("../convex/history.js"),
  lobby: () => import("../convex/lobby.js"),
  presence: () => import("../convex/presence.js"),
};

type Registered = {
  isQuery?: boolean;
  isMutation?: boolean;
  isPublic?: boolean;
};

test("each function the app names is a public backend query or mutation", async () => {
  const refs = Object.values(convexApi).flatMap((group) =>
    Object.values(group)
  );
  assert.ok(refs.length > 0);
  for (const ref of refs) {
    const name = getFunctionName(ref);
    const [moduleName, exportName] = name.split(":");
    const load = modules[moduleName];
    assert.ok(load, `${name}: module isn't listed in this test`);
    const fn = (await load())[exportName] as Registered | undefined;
    assert.ok(fn, `${name}: not exported`);
    assert.ok(fn.isPublic, `${name}: not public`);
    assert.ok(fn.isQuery || fn.isMutation, `${name}: not a query or mutation`);
  }
});
