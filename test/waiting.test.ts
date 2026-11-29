import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameView } from "../shared/schemas.js";
import { playersWaitedFor } from "../frontend/src/table/waiting.js";

type Presence = "here" | "away" | "open" | undefined;

const view = (
  presences: Presence[],
  rulesState: Record<string, unknown> = { hasDealt: false }
): GameView =>
  ({
    seats: presences.map((presence, i) => ({
      seatId: `P${i + 1}`,
      bot: !presence,
      ...(presence ? { presence } : {}),
    })),
    rulesState,
  }) as GameView;

test("a table waits for its open seats before the first deal", () => {
  assert.equal(playersWaitedFor(view(["here", "open", "open"])), 2);
  assert.equal(playersWaitedFor(view(["here", "away", undefined])), 0);
});

test("nothing is waited for once dealt, on a device, or in a game that never waits for a deal", () => {
  assert.equal(playersWaitedFor(view(["here", "open"], { hasDealt: true })), 0);
  assert.equal(playersWaitedFor(view([undefined, undefined])), 0);
  assert.equal(playersWaitedFor(view(["here", "open"], {})), 0);
});
