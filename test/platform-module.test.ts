import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { webPlatform } from "../frontend/src/platform/web.js";

/**
 * ADR 0007: native code lives behind one platform module. Nothing else in the
 * frontend imports Capacitor, so the web build and the game code stay free of
 * Android.
 */

const frontendSrc = join(import.meta.dirname, "../frontend/src");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

test("only the platform module imports Capacitor", () => {
  const offenders = sources(frontendSrc).filter(
    (path) =>
      !path.startsWith(join(frontendSrc, "platform")) &&
      /from\s+["']@capacitor\//.test(readFileSync(path, "utf8"))
  );
  assert.deepEqual(offenders, []);
});

test("in a browser the platform does nothing", async () => {
  assert.equal(webPlatform.isNative, false);
  await webPlatform.holdOrientation("landscape");
  const stop = webPlatform.onOpenedByLink(() => assert.fail("no links in web"));
  stop();
});
