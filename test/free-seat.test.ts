import { test } from "node:test";
import assert from "node:assert/strict";
import { firstFreeSeat } from "../frontend/src/session/freeSeat.js";

const seat = (seatId: string, holder: string | null, isBot = false) => ({
  seatId,
  name: seatId,
  holder,
  isBot,
});

test("joining takes the first seat nobody holds and no bot plays", () => {
  assert.equal(
    firstFreeSeat({
      seats: [seat("N", "Anna"), seat("E", null, true), seat("S", null)],
    }),
    "S"
  );
  assert.equal(
    firstFreeSeat({ seats: [seat("N", "Anna"), seat("E", null, true)] }),
    null
  );
});
