/**
 * Decides when the header's scoreboard opens or closes, and when the
 * scoreboard or the actions point at their copy on the table. Each step compares the input
 * with the previous one, so a reaction fires once per change of what it
 * watches rather than on every view.
 */

export type TableWidget = "actions" | "scoreboards";

export type AttentionInput = {
  gameId: string | null;
  /** The shown table, or null when no game view is loaded. */
  table: {
    hasDealt: boolean;
    hasActions: boolean;
    legalIntents: readonly { type: string }[];
  } | null;
  /** Compared by identity: every view carrying a start-game action closes the scoreboard. */
  lastAction: { action: string } | null | undefined;
  /** Actions count as docked while the bar under the table shows them. */
  docked: Record<TableWidget, boolean>;
  isEndOverlayVisible: boolean;
  isEndOverlayMinimized: boolean;
};

export type AttentionMemory = {
  input: AttentionInput;
  actionsAttentionHandled: boolean;
};

export type AttentionCommand =
  | { kind: "open-scoreboard" }
  | { kind: "close-scoreboard" }
  | { kind: "highlight"; widget: TableWidget };

/** After the deal, only actions are legal: point the player at them. */
function wantsActionsAttention(input: AttentionInput): boolean {
  const table = input.table;
  if (!table || !table.hasDealt || !table.hasActions) return false;
  const actionCount = table.legalIntents.filter(
    (intent) => intent.type === "action"
  ).length;
  const moveCount = table.legalIntents.filter(
    (intent) => intent.type === "move"
  ).length;
  return actionCount > 0 && moveCount === 0;
}

export function stepWidgetAttention(
  prev: AttentionMemory | null,
  input: AttentionInput
): { memory: AttentionMemory; commands: AttentionCommand[] } {
  const commands: AttentionCommand[] = [];
  const changed = (pick: (input: AttentionInput) => unknown) =>
    !prev || pick(prev.input) !== pick(input);

  const wantsAttention = wantsActionsAttention(input);
  const attentionChanged =
    changed(wantsActionsAttention) || changed((i) => i.docked.actions);

  if (
    changed((i) => i.lastAction) &&
    input.lastAction?.action === "start-game"
  ) {
    commands.push({ kind: "close-scoreboard" });
  }
  if (
    changed((i) => i.isEndOverlayVisible) ||
    changed((i) => i.isEndOverlayMinimized) ||
    changed((i) => i.docked.scoreboards)
  ) {
    if (!input.isEndOverlayVisible || input.isEndOverlayMinimized) {
      commands.push({ kind: "close-scoreboard" });
    } else if (input.docked.scoreboards) {
      commands.push({ kind: "close-scoreboard" });
      commands.push({ kind: "highlight", widget: "scoreboards" });
    } else {
      commands.push({ kind: "open-scoreboard" });
    }
  }
  if (changed((i) => i.gameId)) {
    commands.push({ kind: "close-scoreboard" });
  }
  if (changed((i) => i.docked.scoreboards) && input.docked.scoreboards) {
    commands.push({ kind: "close-scoreboard" });
  }

  let handled = prev?.actionsAttentionHandled ?? false;
  if (changed((i) => i.gameId)) handled = false;

  // Actions that are not docked are in the actions panel, which is open
  // while they are the viewer's to choose; nothing need point at them.
  if (attentionChanged) {
    if (!wantsAttention) {
      handled = false;
    } else if (!handled && input.docked.actions) {
      handled = true;
      commands.push({ kind: "highlight", widget: "actions" });
    }
  }

  return {
    memory: { input, actionsAttentionHandled: handled },
    commands,
  };
}
