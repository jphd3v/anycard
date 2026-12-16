import { useMemo } from "react";
import type { GameLayout, GameView } from "../../../shared/schemas";
import { useGameLayout } from "../hooks/useGameLayout";
import { getRotationAngle, rotateLayout } from "../utils/layoutRotation";
import { reseatLayout, type Seating } from "./reseatLayout";
import type { TableWidget } from "./widgetAttention";
import { useIsSmallTable } from "./smallTable";

export type TableLayout = {
  /** The layout as drawn: rotated so the viewer's seat sits at the bottom. */
  layout: GameLayout | null;
  /** Whether a widget has its own zone on the table rather than living only in the header. */
  docked: Record<TableWidget, boolean>;
};

const hasWidget = (layout: GameLayout | null, widget: TableWidget) =>
  layout?.zones.some((zone) => zone.widget === widget) ?? false;

/**
 * Resolves the table layout once for the app: fetched for the rules and the
 * screen orientation, its seats placed by the game's seat order when the
 * view gives one, then rotated so the viewer's seat sits at the bottom.
 * The board, the presenter and the widget policy all read this one result.
 */
export function useTableLayout(
  rulesId: string,
  view: GameView | null,
  playerId: string | null
): TableLayout {
  const fileLayout = useGameLayout(rulesId);

  // Keyed on the seat order and the piles' owners, which change only when
  // the players change places, so the layout keeps its identity across views.
  const seatingKey = view?.seatOrder
    ? JSON.stringify({
        seatOrder: view.seatOrder,
        piles: view.piles
          .filter((pile) => pile.ownerId)
          .map(({ id, ownerId, role }) => ({ id, ownerId, role })),
      } satisfies Seating)
    : null;
  const baseLayout = useMemo(
    () =>
      fileLayout && seatingKey
        ? reseatLayout(fileLayout, JSON.parse(seatingKey) as Seating)
        : fileLayout,
    [fileLayout, seatingKey]
  );

  // Keyed on the angle so the layout keeps its identity across views.
  const angle = useMemo(() => {
    if (!baseLayout || !view || !playerId) return 0;
    return getRotationAngle(baseLayout, view, playerId);
  }, [baseLayout, view, playerId]);
  const layout = useMemo(
    () => (baseLayout ? rotateLayout(baseLayout, angle) : null),
    [baseLayout, angle]
  );

  // The small table is arranged by role and draws no layout zones, so
  // nothing is docked there: the turn bar and the header carry the widgets.
  // Actions are docked only as a bidding keypad; any other game's actions
  // are the turn bar's buttons.
  const isSmallTable = useIsSmallTable();
  const actionsDocked =
    !isSmallTable && !!view?.actions?.keypad && hasWidget(layout, "actions");
  const scoreboardsDocked = !isSmallTable && hasWidget(layout, "scoreboards");
  const docked = useMemo(
    () => ({ actions: actionsDocked, scoreboards: scoreboardsDocked }),
    [actionsDocked, scoreboardsDocked]
  );

  return { layout, docked };
}
