import assert from "node:assert/strict";
import { test } from "node:test";
import {
  stepWidgetAttention,
  type AttentionCommand,
  type AttentionInput,
  type AttentionMemory,
} from "../frontend/src/table/widgetAttention.js";

const ACTION_ONLY = [{ type: "action" }];

function input(overrides: Partial<AttentionInput> = {}): AttentionInput {
  return {
    gameId: "g1",
    table: { hasDealt: false, hasActions: true, legalIntents: [] },
    lastAction: null,
    docked: { actions: false, scoreboards: false },
    isEndOverlayVisible: false,
    isEndOverlayMinimized: false,
    ...overrides,
  };
}

/** Feeds inputs in order and returns the commands of the last step. */
function run(...inputs: AttentionInput[]): {
  commands: AttentionCommand[];
  memory: AttentionMemory | null;
} {
  let memory: AttentionMemory | null = null;
  let commands: AttentionCommand[] = [];
  for (const next of inputs) {
    ({ memory, commands } = stepWidgetAttention(memory, next));
  }
  return { commands, memory };
}

const kinds = (commands: AttentionCommand[]) => commands.map((c) => c.kind);

const dealtWithActionsOnly = (overrides: Partial<AttentionInput> = {}) =>
  input({
    table: { hasDealt: true, hasActions: true, legalIntents: ACTION_ONLY },
    ...overrides,
  });

test("after the deal with only actions legal, docked actions are highlighted", () => {
  const docked = { actions: true, scoreboards: false };
  const { commands } = run(input({ docked }), dealtWithActionsOnly({ docked }));
  assert.deepEqual(commands, [{ kind: "highlight", widget: "actions" }]);
});

test("actions in the panel get no cue, since the panel is open for them", () => {
  assert.deepEqual(run(input(), dealtWithActionsOnly()).commands, []);
});

test("actions draw attention once until moves become legal again", () => {
  const docked = { actions: true, scoreboards: false };
  const first = dealtWithActionsOnly({ docked });
  const again = dealtWithActionsOnly({
    table: { hasDealt: true, hasActions: true, legalIntents: ACTION_ONLY },
    docked,
  });
  assert.deepEqual(kinds(run(input({ docked }), first, again).commands), []);

  const withMove = dealtWithActionsOnly({
    table: {
      hasDealt: true,
      hasActions: true,
      legalIntents: [{ type: "action" }, { type: "move" }],
    },
    docked,
  });
  assert.deepEqual(kinds(run(input({ docked }), first, withMove).commands), []);
  assert.deepEqual(
    kinds(run(input({ docked }), first, withMove, again).commands),
    ["highlight"]
  );
});

test("switching games closes the scoreboard", () => {
  const { commands } = run(input(), input({ gameId: "g2" }));
  assert.deepEqual(kinds(commands), ["close-scoreboard"]);
});

test("the end overlay opens the scoreboard panel unless it is docked", () => {
  assert.deepEqual(
    kinds(run(input(), input({ isEndOverlayVisible: true })).commands),
    ["open-scoreboard"]
  );

  const docked = { actions: false, scoreboards: true };
  assert.deepEqual(
    run(input({ docked }), input({ docked, isEndOverlayVisible: true }))
      .commands,
    [{ kind: "close-scoreboard" }, { kind: "highlight", widget: "scoreboards" }]
  );
});

test("minimizing or hiding the end overlay closes the scoreboard", () => {
  const shown = input({ isEndOverlayVisible: true });
  assert.deepEqual(
    kinds(run(shown, { ...shown, isEndOverlayMinimized: true }).commands),
    ["close-scoreboard"]
  );
  assert.deepEqual(kinds(run(shown, input()).commands), ["close-scoreboard"]);
});

test("each view whose last action is start-game closes the scoreboard", () => {
  const start = { action: "start-game" };
  assert.deepEqual(kinds(run(input(), input({ lastAction: start })).commands), [
    "close-scoreboard",
  ]);
  assert.deepEqual(
    kinds(
      run(
        input({ lastAction: { action: "start-game" } }),
        input({ lastAction: { action: "start-game" } })
      ).commands
    ),
    ["close-scoreboard"]
  );
  const sameAction = input({ lastAction: start });
  assert.deepEqual(kinds(run(sameAction, sameAction).commands), []);
  assert.deepEqual(
    kinds(run(input(), input({ lastAction: { action: "pass" } })).commands),
    []
  );
});

test("a scoreboard that becomes docked closes its panel", () => {
  const docked = { actions: false, scoreboards: true };
  assert.deepEqual(kinds(run(input(), input({ docked })).commands), [
    "close-scoreboard",
    "close-scoreboard",
  ]);
});
