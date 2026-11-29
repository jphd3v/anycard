import { test } from "node:test";
import assert from "node:assert/strict";
import { createFamilyChecks } from "../backend/src/identity/family-checks.js";

test("a command waits for the family check under way, then sees its result", async () => {
  const checks = createFamilyChecks<object>();
  const connection = {};
  let member = false;
  let finish!: () => void;
  void checks.track(
    connection,
    new Promise<void>((resolve) => {
      finish = () => {
        member = true;
        resolve();
      };
    })
  );

  const decided = checks.settled(connection).then(() => member);
  finish();
  assert.equal(await decided, true);
});

test("a failed check still lets commands through to be refused, and no check means no wait", async () => {
  const checks = createFamilyChecks<object>();
  const connection = {};
  void checks.track(connection, Promise.reject(new Error("database down")));
  await checks.settled(connection);
  await checks.settled({});
});
