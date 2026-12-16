import { test } from "node:test";
import assert from "node:assert/strict";
import { safeStartViewTransition } from "../frontend/src/utils/viewTransition.js";

test("an update while a transition runs applies at once instead of cutting the transition short", async () => {
  let finish = () => {};
  let started = 0;
  Object.assign(globalThis, {
    document: {
      visibilityState: "visible",
      startViewTransition(update: () => void) {
        started += 1;
        update();
        return {
          ready: Promise.resolve(),
          finished: new Promise<void>((resolve) => {
            finish = resolve;
          }),
          skipTransition() {},
        };
      },
    },
  });
  const applied: string[] = [];
  safeStartViewTransition(() => applied.push("flight"));
  safeStartViewTransition(() => applied.push("panel"));
  assert.deepEqual(applied, ["flight", "panel"]);
  assert.equal(started, 1);

  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  safeStartViewTransition(() => applied.push("next"));
  assert.equal(started, 2);
});
