import { test } from "node:test";
import assert from "node:assert/strict";
import type { ActionCell, GameView } from "../shared/schemas.js";
import {
  actionsFitInBar,
  actionsNeedPanel,
  enabledActions,
  onlyActionsLeft,
} from "../frontend/src/table/barActions.js";

const cell = (id: string, col: number, enabled = true): ActionCell => ({
  id,
  label: id,
  row: 0,
  col,
  enabled,
});

const view = (cells: ActionCell[]): GameView => ({
  gameId: "g",
  rulesId: "two-seats",
  gameName: "Two seats",
  stateVersion: 1,
  piles: [],
  currentPlayer: "P1",
  winner: null,
  actions: { rows: 1, cols: cells.length, cells },
  scoreboards: [],
});

test("the bar shows the enabled actions in grid order", () => {
  const actions = enabledActions(
    view([cell("gin", 2), cell("knock", 1), cell("pass", 0, false)])
  );
  assert.deepEqual(
    actions.map((action) => action.id),
    ["knock", "gin"]
  );
});

test("a few actions fit in the bar; none, or a keypad of them, do not", () => {
  assert.equal(actionsFitInBar(view([cell("knock", 0)])), true);
  assert.equal(actionsFitInBar(view([cell("pass", 0, false)])), false);
  assert.equal(
    actionsFitInBar(
      view(Array.from({ length: 5 }, (_, i) => cell(`bid-${i}`, i)))
    ),
    false
  );
});

test("the actions stand out when they are all a player can do", () => {
  const go = {
    type: "action" as const,
    gameId: "g",
    playerId: "P1",
    action: "go",
  };
  const play = {
    type: "move" as const,
    gameId: "g",
    playerId: "P1",
    fromPileId: "P1-hand",
    toPileId: "table",
    cardId: 1,
  };
  const withIntents = (
    cells: ActionCell[],
    legalIntents: GameView["legalIntents"]
  ) => ({
    ...view(cells),
    legalIntents,
  });
  assert.equal(onlyActionsLeft(withIntents([cell("go", 0)], [go])), true);
  assert.equal(
    onlyActionsLeft(withIntents([cell("go", 0)], [go, play])),
    false,
    "a card can still be played"
  );
  assert.equal(onlyActionsLeft(withIntents([cell("go", 0)], [])), false);
  const keypad = [0, 1, 2, 3, 4].map((col) => cell(`bid-${col}`, col));
  assert.equal(
    onlyActionsLeft(withIntents(keypad, [go])),
    false,
    "a keypad opens in its panel instead"
  );
});

test("a bidding table stays open, dimmed, when no bid is the viewer's", () => {
  const keypad = (enabled: boolean) => ({
    ...view([0, 1, 2, 3, 4].map((col) => cell(`bid-${col}`, col, enabled))),
    actions: {
      rows: 1,
      cols: 5,
      keypad: true,
      cells: [0, 1, 2, 3, 4].map((col) => cell(`bid-${col}`, col, enabled)),
    },
  });
  assert.equal(actionsNeedPanel(keypad(false)), true);
  assert.equal(actionsNeedPanel(keypad(true)), false, "waits for its intents");
  const fewLeft = view([cell("bid-0", 0), cell("bid-1", 1, false)]);
  assert.equal(
    actionsFitInBar({
      ...fewLeft,
      actions: { ...fewLeft.actions, keypad: true },
    }),
    false,
    "the last few bids do not turn into bar buttons"
  );
});

test("a bar cell under a dimmed bidding table is a bar button, not a panel cell", () => {
  const bids = [0, 1, 2].map((col) => cell(`bid-${col}`, col, false));
  const ready = { ...cell("ready", 0), row: 1, bar: true };
  const open = view([...bids, ready]);
  const keypad = {
    ...open,
    actions: { ...open.actions!, rows: 1, keypad: true },
  };
  assert.deepEqual(
    enabledActions(keypad).map((action) => action.id),
    ["ready"]
  );
  assert.equal(actionsFitInBar(keypad), true);
  assert.equal(actionsNeedPanel(keypad), true, "the table stays open");
});
