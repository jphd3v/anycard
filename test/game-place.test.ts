import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isOnDevice,
  newDeviceGameId,
} from "../frontend/src/connection/gamePlace.js";

/**
 * A game's id says where it lives: ids the device makes route to the
 * device's engine, and the server's never do.
 */

test("a game the device starts is known to be on the device", () => {
  const id = newDeviceGameId();
  assert.equal(isOnDevice(id), true);
  assert.notEqual(newDeviceGameId(), id, "each game gets its own id");
});

test("a server game is not on the device", () => {
  assert.equal(isOnDevice("k7m2p9qx"), false);
});
