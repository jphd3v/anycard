import assert from "node:assert/strict";
import { test } from "node:test";
import { createPayloadQueue } from "../frontend/src/presenter/payloadQueue.js";

function setup(show?: (payload: string) => Promise<void>) {
  const log: string[] = [];
  const gates: Array<() => void> = [];
  const queue = createPayloadQueue<string>({
    take: (payload) => {
      log.push(`take ${payload}`);
      return payload;
    },
    show:
      show ??
      ((payload, run) => {
        log.push(`show ${payload} behind=${run.remaining} g=${run.generation}`);
        return new Promise<void>((resolve) => gates.push(resolve));
      }),
    shown: () => log.push("shown"),
    stopped: () => log.push("stopped"),
    drained: () => log.push("drained"),
  });
  return { queue, log, gates };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("payloads are shown one at a time, oldest first, then the queue drains", async () => {
  const { queue, log, gates } = setup();
  const first = queue.push("a", () => log.push("queued a"));
  const second = queue.push("b", () => log.push("queued b"));
  await tick();
  assert.deepEqual(log, [
    "queued a",
    "take a",
    "show a behind=0 g=0",
    "queued b",
  ]);
  assert.equal(queue.isIdle(), false);
  assert.equal(queue.hasNoBacklog(), false);
  gates.shift()!();
  await tick();
  assert.deepEqual(log.slice(4), ["shown", "take b", "show b behind=0 g=0"]);
  assert.equal(queue.hasNoBacklog(), true);
  gates.shift()!();
  await Promise.all([first, second]);
  assert.deepEqual(log.slice(7), ["shown", "stopped", "drained"]);
  assert.equal(queue.isIdle(), true);
});

test("a payload shown with others waiting says how many", async () => {
  const { queue, log, gates } = setup();
  void queue.push("a", () => {});
  void queue.push("b", () => {});
  void queue.push("c", () => {});
  gates.shift()!();
  await tick();
  assert.ok(log.includes("show b behind=1 g=0"));
});

test("keeping the newest drops what waits behind the one being shown", async () => {
  const { queue, log, gates } = setup();
  void queue.push("a", () => {});
  void queue.push("b", () => {});
  void queue.push("c", () => {});
  queue.keepNewest();
  gates.shift()!();
  await tick();
  assert.ok(log.includes("show c behind=0 g=0"));
  assert.ok(!log.includes("take b"));
});

test("a reset drops the queue and outdates what is being shown", async () => {
  const { queue, log, gates } = setup();
  void queue.push("a", () => {});
  void queue.push("b", () => {});
  queue.reset();
  assert.equal(queue.generation(), 1);
  gates.shift()!();
  await tick();
  assert.ok(!log.includes("take b"));
  void queue.push("c", () => {});
  await tick();
  assert.ok(log.includes("show c behind=0 g=1"));
});

test("a payload that fails to show stops the queue without draining it", async () => {
  const { queue, log } = setup(async () => {
    throw new Error("boom");
  });
  await assert.rejects(
    queue.push("a", () => {}),
    /boom/
  );
  assert.deepEqual(log, ["take a", "stopped"]);
  assert.equal(queue.isIdle(), true);
});
