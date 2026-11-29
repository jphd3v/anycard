import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sha256 } from "../backend/src/util/sha256.js";

test("sha256 matches node:crypto across padding boundaries and UTF-8", () => {
  const inputs = ["", "abc", "x".repeat(55), "x".repeat(56), "x".repeat(64)];
  inputs.push("salt|P1|42", "äö€🃏".repeat(30));
  for (const input of inputs) {
    assert.equal(
      Buffer.from(sha256(input)).toString("hex"),
      createHash("sha256").update(input).digest("hex"),
      JSON.stringify(input.slice(0, 12))
    );
  }
});
