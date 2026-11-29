import { useEffect, useMemo, useRef } from "react";
import { actionsFitInBar } from "./barActions";
import type { GameView } from "../../../shared/schemas";
import { describeLifecycle } from "../../../shared/lifecycle";
import type { TableLayout } from "./useTableLayout";
import type { TableChrome } from "./tableChrome";
import { stepWidgetAttention, type AttentionMemory } from "./widgetAttention";

type Inputs = {
  gameId: string | null;
  view: GameView | null;
  table: TableLayout;
  isEndOverlayVisible: boolean;
  isEndOverlayMinimized: boolean;
  chrome: TableChrome;
};

/** Steps the widget attention policy on each change and lets the chrome act. */
export function useWidgetAttention({
  gameId,
  view,
  table,
  isEndOverlayVisible,
  isEndOverlayMinimized,
  chrome,
}: Inputs): void {
  const memoryRef = useRef<AttentionMemory | null>(null);
  // Actions shown in the bar under the table are on screen like docked ones:
  // the panel need not open, and a cue highlights them where they are.
  const actionsInBar = !table.docked.actions && actionsFitInBar(view);
  const docked = useMemo(
    () => ({ ...table.docked, actions: table.docked.actions || actionsInBar }),
    [table.docked, actionsInBar]
  );

  useEffect(() => {
    const { memory, commands } = stepWidgetAttention(memoryRef.current, {
      gameId,
      table: view
        ? {
            hasDealt: describeLifecycle(view).hasDealt,
            hasActions: (view.actions?.cells?.length ?? 0) > 0,
            legalIntents: view.legalIntents ?? [],
          }
        : null,
      lastAction: view?.lastAction,
      docked,
      isEndOverlayVisible,
      isEndOverlayMinimized,
    });
    memoryRef.current = memory;
    chrome.apply(commands);
  }, [
    chrome,
    gameId,
    view,
    docked,
    isEndOverlayVisible,
    isEndOverlayMinimized,
  ]);

  useEffect(() => () => chrome.reset(), [chrome]);
}
