import { test } from "node:test";
import assert from "node:assert/strict";
import {
  copiedVersionText,
  serverVersionLine,
} from "../frontend/src/components/aboutVersion.js";

// 2026-11-14 22:00 UTC
const NOV_14_22H = Date.UTC(2026, 10, 14, 22, 0) / 1000;

test("a server built from another commit is named under the app's", () => {
  assert.equal(
    serverVersionLine("85eaa3f", {
      commitHash: "1587e64",
      commitUnixTs: NOV_14_22H,
    }),
    "Server 1587e64 · 2026-11-14 22:00 UTC"
  );
});

test("a server without a commit time still shows its commit", () => {
  assert.equal(
    serverVersionLine("85eaa3f", { commitHash: "1587e64", commitUnixTs: null }),
    "Server 1587e64"
  );
});

test("the same commit, no server or an unknown one adds nothing", () => {
  const same = { commitHash: "85eaa3f", commitUnixTs: NOV_14_22H };
  assert.equal(serverVersionLine("85eaa3f", same), null);
  assert.equal(serverVersionLine("85eaa3f", null), null);
  assert.equal(
    serverVersionLine("85eaa3f", { commitHash: "dev", commitUnixTs: null }),
    null
  );
});

test("the version button copies the server line under the app's", () => {
  assert.equal(
    copiedVersionText("85eaa3f · 2026-11-14 20:00 UTC", "Server 1587e64"),
    "85eaa3f · 2026-11-14 20:00 UTC\nServer 1587e64"
  );
});

test("without a server line the version button copies the app's alone", () => {
  assert.equal(copiedVersionText("85eaa3f", null), "85eaa3f");
});
