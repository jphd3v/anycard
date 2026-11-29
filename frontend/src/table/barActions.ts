import type { ActionCell, GameView } from "../../../shared/schemas";

/** More actions than this (a bidding keypad) open the actions panel instead. */
const MAX_BAR_ACTIONS = 4;

/** The actions the rules have enabled now, in grid order. */
function enabledCells(view: GameView | null): ActionCell[] {
  return [...(view?.actions?.cells ?? [])]
    .filter((cell) => cell.enabled)
    .sort((a, b) => a.row - b.row || a.col - b.col);
}

/** The buttons the bar shows: a keypad's own cells stay in its panel. */
export function enabledActions(view: GameView | null): ActionCell[] {
  return enabledCells(view).filter(
    (cell) => !view?.actions?.keypad || cell.bar
  );
}

/**
 * Whether the bar under the table shows the game's actions as buttons. Read
 * from the action grid, not from the legal intents, because those are hidden
 * while the table animates and the answer must not flicker with them.
 */
export function actionsFitInBar(view: GameView | null): boolean {
  const count = enabledActions(view).length;
  return count > 0 && (!!view?.actions?.keypad || count <= MAX_BAR_ACTIONS);
}

/**
 * Whether the actions panel is open: a bidding table (a keypad) from the
 * first bid to the last, whoever's turn it is, with the bids that are not
 * available dimmed; or any other choice among more actions than the bar
 * holds. While the viewer can choose, it waits for the shown view to have its legal
 * intents, which are hidden while the table animates, so a deal or a move
 * lands rather than being covered.
 */
export function actionsNeedPanel(view: GameView | null): boolean {
  const enabled = enabledCells(view).filter((cell) => !cell.bar).length;
  if (view?.actions?.keypad && enabled === 0) return true;
  if (!view?.actions?.keypad && enabled <= MAX_BAR_ACTIONS) return false;
  return (view?.legalIntents ?? []).some((intent) => intent.type === "action");
}

/**
 * Whether the game's actions are all the viewer can do now: no card can
 * move, and the actions fit in the bar. Read from the newest state, whose
 * legal intents are not hidden while the table animates.
 */
export function onlyActionsLeft(view: GameView | null): boolean {
  const legal = view?.legalIntents ?? [];
  return (
    legal.length > 0 &&
    legal.every((intent) => intent.type === "action") &&
    actionsFitInBar(view)
  );
}
