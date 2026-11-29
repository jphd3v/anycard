import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createTableChrome,
  type ChromePanel,
} from "../frontend/src/table/tableChrome.js";

function harness() {
  let now = 0;
  let nextHandle = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const open = new Set<ChromePanel>();
  const highlights: string[] = [];
  let batches = 0;
  const chrome = createTableChrome({
    clock: {
      setTimeout: (callback, ms) => {
        const handle = nextHandle++;
        timers.set(handle, { at: now + ms, callback });
        return handle;
      },
      clearTimeout: (handle) => timers.delete(handle),
    },
    panels: {
      isOpen: (panel) => open.has(panel),
      set: (panel, isOpen) => {
        if (isOpen) open.add(panel);
        else open.delete(panel);
      },
    },
    highlight: (widget) => highlights.push(widget),
    batch: (update) => {
      batches += 1;
      update();
    },
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [handle, timer] of [...timers].sort(
      ([, a], [, b]) => a.at - b.at
    )) {
      if (timer.at > now) continue;
      timers.delete(handle);
      timer.callback();
    }
  };
  return {
    chrome,
    open,
    highlights,
    advance,
    pending: () => timers.size,
    batches: () => batches,
  };
}

test("leaving a game cancels a close still due", () => {
  const { chrome, open, advance, pending } = harness();
  chrome.closeAll({ delayMs: 500 });
  chrome.reset();
  open.add("menu");
  advance(1000);

  assert.deepEqual([...open], ["menu"]);
  assert.equal(pending(), 0);
});

test("the scores choice points at a docked scoreboard instead of opening it", () => {
  const { chrome, open, highlights } = harness();
  open.add("scoreboard");

  chrome.clickScoreboard(true);
  assert.equal(open.has("scoreboard"), false);
  assert.deepEqual(highlights, ["scoreboards"]);

  chrome.clickScoreboard(false);
  assert.equal(open.has("scoreboard"), true);
  chrome.clickScoreboard(false);
  assert.equal(open.has("scoreboard"), false);
});

test("a delayed close leaves a panel opened after it was asked for", () => {
  const { chrome, open, advance } = harness();
  open.add("scoreboard");
  chrome.closeAll({ delayMs: 500 });
  advance(200);
  open.add("menu");
  advance(300);
  assert.deepEqual([...open], ["menu"]);
});

test("the menu button opens and closes the menu, each tap as one change", () => {
  const { chrome, open, batches } = harness();
  chrome.toggle("menu");
  assert.deepEqual([...open], ["menu"]);
  chrome.toggle("menu");
  assert.deepEqual([...open], []);
  assert.equal(batches(), 2);
});

test("closing the menu for another panel opens it in the same change", () => {
  const { chrome, open, batches } = harness();
  chrome.toggle("menu");
  const seen: ChromePanel[][] = [];
  chrome.close("menu", () => {
    open.add("log");
    seen.push([...open]);
  });
  assert.deepEqual(
    seen,
    [["log"]],
    "the menu is already closed as the log opens"
  );
  assert.deepEqual([...open], ["log"]);
  assert.equal(batches(), 2);
});
