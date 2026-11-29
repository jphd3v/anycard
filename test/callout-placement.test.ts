import { test } from "node:test";
import assert from "node:assert/strict";
import { calloutBeside } from "../frontend/src/table/calloutPlacement.js";

const table = { left: 0, top: 0, width: 1200, height: 800 };
const pod = (left: number, top: number) => ({
  left,
  top,
  width: 60,
  height: 40,
});

test("a side seat's move is called out beside its pod, toward the middle", () => {
  assert.deepEqual(calloutBeside(pod(1120, 300), table), {
    x: 1120,
    y: 320,
    side: "left",
  });
  assert.deepEqual(calloutBeside(pod(20, 300), table), {
    x: 80,
    y: 320,
    side: "right",
  });
});

test("a seat in the middle is called out to the left of its pod", () => {
  assert.deepEqual(calloutBeside(pod(570, 20), table), {
    x: 570,
    y: 40,
    side: "left",
  });
});

test("a pod that asks for a side gets it, centred on the pod", () => {
  assert.deepEqual(calloutBeside(pod(100, 20), table, "below"), {
    x: 130,
    y: 60,
    side: "below",
  });
  assert.deepEqual(calloutBeside(pod(570, 700), table, "above"), {
    x: 600,
    y: 700,
    side: "above",
  });
});
