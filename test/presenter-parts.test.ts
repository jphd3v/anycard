import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameView, ViewEventPayload } from "../shared/schemas.js";
import {
  ACTION_BUBBLE_MS,
  bubbleFor,
  createActionBubbles,
  createFloatingList,
} from "../frontend/src/presenter/floating.js";
import {
  COUNT_STEP_MS,
  countBack,
  countNext,
  countToggle,
  createScoreCount,
  takeScoreSteps,
  type ScoreCount,
} from "../frontend/src/presenter/scoreCount.js";
import { createSkipWait } from "../frontend/src/presenter/skipWait.js";
import {
  NO_START_GAME,
  START_GAME_PENDING_TIMEOUT_MS,
  createStartGameProgress,
  dealsCards,
  deriveStartOverlay,
} from "../frontend/src/presenter/startGameProgress.js";
import { FakeClock, flushMicrotasks } from "./fake-clock.js";

function view(extra: Partial<GameView> = {}): GameView {
  return {
    gameId: "g1",
    rulesId: "test",
    gameName: "Test",
    stateVersion: 1,
    piles: [
      { id: "deck", label: "deck", cards: [] },
      { id: "hand-a", label: "a", ownerId: "a", role: "hand", cards: [] },
      { id: "hand-b", label: "b", ownerId: "b", role: "hand", cards: [] },
    ],
    winner: null,
    currentPlayer: "a",
    actions: { rows: 0, cols: 0, cells: [] },
    rulesState: { hasDealt: true },
    scoreboards: [],
    ...extra,
  };
}

const move = (to: string, count: number): ViewEventPayload => ({
  type: "move-cards",
  fromPileId: "deck",
  toPileId: to,
  cardIds: [1, ...Array.from({ length: count - 1 }, (_, i) => i + 2)],
});

const score = (text: string): ViewEventPayload => ({
  type: "announce",
  text,
  announceKind: "score",
});

test("a deal is four or more cards from one pile into two or more hands", () => {
  assert.equal(
    dealsCards(view(), [move("hand-a", 2), move("hand-b", 2)]),
    true
  );
  assert.equal(dealsCards(view(), [move("hand-a", 5)]), false);
  assert.equal(
    dealsCards(view(), [move("hand-a", 1), move("hand-b", 2)]),
    false
  );
});

test("the start prompt shows before the deal and while it animates", () => {
  const undealt = view({ rulesState: { hasDealt: false } });
  assert.deepEqual(deriveStartOverlay(undealt, NO_START_GAME), {
    mode: "first",
    busy: false,
  });
  assert.deepEqual(
    deriveStartOverlay(
      view({ rulesState: { hasDealt: false, dealNumber: 2 } }),
      NO_START_GAME
    ),
    { mode: "next", busy: false }
  );
  assert.deepEqual(deriveStartOverlay(view(), NO_START_GAME), {
    mode: "hidden",
    busy: false,
  });
  assert.deepEqual(
    deriveStartOverlay(view(), {
      isPending: false,
      isAnimating: true,
      pendingKind: "next",
    }),
    { mode: "next", busy: true }
  );
  assert.deepEqual(
    deriveStartOverlay(view({ winner: "a" }), {
      ...NO_START_GAME,
      isPending: true,
    }),
    { mode: "hidden", busy: true }
  );
});

test("a start the viewer asked for is given up after a timeout", async () => {
  const clock = new FakeClock();
  let changes = 0;
  const progress = createStartGameProgress({
    clock,
    onChange: () => (changes += 1),
  });
  progress.markPending("next");
  assert.deepEqual(progress.current(), {
    isPending: true,
    isAnimating: false,
    pendingKind: "next",
  });
  await clock.advance(START_GAME_PENDING_TIMEOUT_MS);
  assert.equal(progress.current().isPending, false);
  assert.equal(changes, 2);
});

test("a deal animates until the same action finishes, and ends the wait for it", async () => {
  const clock = new FakeClock();
  const progress = createStartGameProgress({ clock, onChange: () => {} });
  progress.markPending("first");
  progress.beginDeal("x1", true);
  assert.deepEqual(progress.current(), {
    isPending: false,
    isAnimating: true,
    pendingKind: "first",
  });
  assert.equal(progress.isShowing("x1"), true);
  assert.equal(progress.finishDeal("x0"), false);
  assert.equal(progress.finishDeal("x1"), true);
  assert.deepEqual(progress.current(), NO_START_GAME);
  // The pending timeout was cancelled with the deal's start.
  await clock.advance(START_GAME_PENDING_TIMEOUT_MS);
  assert.deepEqual(progress.current(), NO_START_GAME);
});

test("a deal mid-round animates without ending a pending start", () => {
  const progress = createStartGameProgress({
    clock: new FakeClock(),
    onChange: () => {},
  });
  progress.markPending("next");
  progress.beginDeal("x2", false);
  assert.deepEqual(progress.current(), {
    isPending: true,
    isAnimating: true,
    pendingKind: "next",
  });
});

test("a restart deals once the reset, undealt game arrives", () => {
  const progress = createStartGameProgress({
    clock: new FakeClock(),
    onChange: () => {},
  });
  let starts = 0;
  progress.startAfterRestart(() => (starts += 1));
  assert.equal(progress.current().pendingKind, "first");
  progress.receive(view());
  assert.equal(starts, 0, "the old, dealt game is still showing");
  progress.receive(view({ rulesState: { hasDealt: false } }));
  progress.receive(view({ rulesState: { hasDealt: false } }));
  assert.equal(starts, 1);
});

test("clearing start progress forgets a pending restart and the deal shown", () => {
  const progress = createStartGameProgress({
    clock: new FakeClock(),
    onChange: () => {},
  });
  let starts = 0;
  progress.startAfterRestart(() => (starts += 1));
  progress.beginDeal("x1", true);
  progress.clear();
  progress.receive(view({ rulesState: { hasDealt: false } }));
  assert.equal(starts, 0);
  assert.equal(progress.isShowing("x1"), false);
  assert.deepEqual(progress.current(), NO_START_GAME);
});

test("two or more scores leave the payload as count steps; one stays", () => {
  const other: ViewEventPayload = { type: "announce", text: "Go" };
  const two = view({
    lastViewEvents: [score("15 for 2"), other, score("Pair for 2")],
  });
  const taken = takeScoreSteps(two);
  assert.deepEqual(
    taken.steps?.map((step) => step.label),
    ["15 for 2", "Pair for 2"]
  );
  assert.deepEqual(taken.payload.lastViewEvents, [other]);

  const one = view({ lastViewEvents: [score("15 for 2")] });
  assert.deepEqual(takeScoreSteps(one), { payload: one, steps: null });
});

test("a count steps back and forth and plays from the start at its end", () => {
  const steps = [{ label: "a" }, { label: "b" }];
  const at = (index: number, playing = false): ScoreCount => ({
    steps,
    index,
    playing,
  });
  assert.deepEqual(countNext(at(1, true)), at(2));
  assert.equal(countNext(at(2)), null);
  assert.deepEqual(countBack(at(2, true)), at(1));
  assert.deepEqual(countBack(at(1)), at(1));
  assert.deepEqual(countToggle(at(1)), at(1, true));
  assert.deepEqual(countToggle(at(1, true)), at(1));
  assert.deepEqual(countToggle(at(2)), at(1, true));
});

test("a taken count waits unseen, then plays its steps and stops at the last", async () => {
  const clock = new FakeClock();
  const count = createScoreCount({ clock, onChange: () => {} });
  count.take(view({ lastViewEvents: [score("a"), score("b"), score("c")] }));
  assert.equal(count.current()?.index, 0);
  count.showPending();
  assert.deepEqual(count.current()?.index, 1);
  count.toggle();
  await clock.advance(COUNT_STEP_MS);
  assert.equal(count.current()?.index, 2);
  await clock.advance(COUNT_STEP_MS);
  assert.deepEqual(
    { index: count.current()?.index, playing: count.current()?.playing },
    { index: 3, playing: false }
  );
  count.next();
  assert.equal(count.current(), null);
});

test("a new deal ends a count still shown", () => {
  const count = createScoreCount({
    clock: new FakeClock(),
    onChange: () => {},
  });
  count.take(view({ lastViewEvents: [score("a"), score("b")] }));
  count.showPending();
  count.take(
    view({
      lastAction: { id: "d", playerId: "a", action: "start-game" },
    })
  );
  assert.equal(count.current(), null);
});

test("only another player's choice gets a bubble, once", () => {
  const choice = { id: "1", playerId: "b", action: "pass", label: "Pass" };
  assert.deepEqual(bubbleFor(choice, null, "a"), {
    kind: "action",
    label: "Pass",
    seatId: "b",
  });
  assert.equal(bubbleFor(choice, "1", "a"), null);
  assert.equal(bubbleFor(choice, null, "b"), null);
  assert.equal(bubbleFor({ ...choice, action: "move" }, null, "a"), null);
  assert.equal(bubbleFor({ ...choice, action: "start-game" }, null, "a"), null);
  assert.equal(bubbleFor({ ...choice, quiet: true }, null, "a"), null);
  assert.equal(bubbleFor(undefined, null, "a"), null);
});

test("an action bubble shows once per action and expires on its own", async () => {
  const clock = new FakeClock();
  let changes = 0;
  let ids = 0;
  const bubbles = createActionBubbles({
    clock,
    createId: () => `b${++ids}`,
    onChange: () => (changes += 1),
  });
  const shown = view({
    lastAction: { id: "1", playerId: "b", action: "pass", label: "Pass" },
  });
  bubbles.noteView(shown, "a");
  bubbles.noteView(shown, "a");
  assert.deepEqual(bubbles.current(), [
    { id: "b1", kind: "action", label: "Pass", seatId: "b" },
  ]);
  assert.equal(changes, 0, "a bubble shows with the commit that added it");
  await clock.advance(ACTION_BUBBLE_MS);
  assert.deepEqual(bubbles.current(), []);
  assert.equal(changes, 1);
  assert.equal(bubbles.remove("b1"), false);
});

test("the floating list keeps its identity until something floating changes", () => {
  const list = createFloatingList();
  const bubbles = [
    { id: "b1", kind: "action" as const, label: "Pass", seatId: "b" },
  ];
  const first = list(bubbles, null, null);
  assert.equal(list(bubbles, null, null), first);
  const count: ScoreCount = {
    steps: [{ label: "15 for 2" }],
    index: 1,
    playing: false,
  };
  const withCount = list(bubbles, null, count);
  assert.notEqual(withCount, first);
  assert.deepEqual(withCount.at(-1), {
    id: "count-1",
    kind: "announcement",
    label: "15 for 2",
    anchor: undefined,
    durationMs: 0,
    steady: true,
  });
});

test("a skip ends pending waits and makes later ones return at once", async () => {
  const clock = new FakeClock();
  const skip = createSkipWait(clock);
  let done = false;
  void skip.wait(1000).then(() => (done = true));
  await clock.advance(500);
  assert.equal(done, false);
  skip.request();
  await flushMicrotasks();
  assert.equal(done, true);

  let later = false;
  void skip.wait(1000).then(() => (later = true));
  await flushMicrotasks();
  assert.equal(later, true);

  skip.clear();
  assert.equal(skip.isRequested(), false);
  let cleared = false;
  void skip.wait(1000).then(() => (cleared = true));
  await clock.advance(999);
  assert.equal(cleared, false);
  await clock.advance(1);
  assert.equal(cleared, true);
});

test("a skip finishes the transition under way; cancelling does not skip later waits", async () => {
  const skip = createSkipWait(new FakeClock());
  let skipped = 0;
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const waiting = skip.awaitTransition({
    finished,
    skip: () => {
      skipped += 1;
      finish();
    },
  });
  skip.request();
  await waiting;
  assert.equal(skipped, 1);
  skip.request();
  assert.equal(skipped, 1, "a finished transition is forgotten");

  skip.clear();
  let finishAgain = () => {};
  void skip.awaitTransition({
    finished: new Promise<void>((resolve) => (finishAgain = resolve)),
    skip: () => {
      skipped += 1;
      finishAgain();
    },
  });
  skip.cancel();
  assert.equal(skipped, 2);
  assert.equal(skip.isRequested(), false);
});
