import { useDndContext } from "@dnd-kit/core";
import { useAtom, useAtomValue } from "jotai";
import { useCallback } from "react";
import { moveTypeAtom, selectedCardAtom } from "../state";
import { useTableIntents } from "./TableIntentsContext";
import type { TableActor, TableIntents } from "./tableIntents";

/**
 * Moving a card by hand, by tap or by drag: which card is being moved, where
 * it may go, and playing it there. In tap mode the card is the one tapped
 * and still chosen; otherwise it is the one being dragged. Piles, zones and
 * the middle of a small table all ask here, so they agree.
 */

export type MovingCard = { fromPileId: string; cardId: number };

/** The card being moved: the chosen one in tap mode, else the dragged one. */
export function movingCard(
  tapMode: boolean,
  chosen: MovingCard | null,
  dragged: unknown
): MovingCard | null {
  if (tapMode) return chosen;
  const drag = dragged as { pileId?: unknown; cardId?: unknown } | undefined;
  return typeof drag?.cardId === "number" && typeof drag.pileId === "string"
    ? { fromPileId: drag.pileId, cardId: drag.cardId }
    : null;
}

/** Whether `card` may go to `toPileId` for this viewer now. */
export function mayGoTo(
  legalMove: TableIntents["legalMove"],
  actor: TableActor | null,
  card: MovingCard | null,
  toPileId: string
): boolean {
  return (
    !!card && !!actor && legalMove(actor, { ...card, toPileId }) !== undefined
  );
}

/** The chosen card in tap mode, without anything about the table. */
export function useCardChoice() {
  const [chosen, setChosen] = useAtom(selectedCardAtom);
  const tapMode = useAtomValue(moveTypeAtom) === "click";
  const choose = useCallback(
    (fromPileId: string, cardId: number) => setChosen({ fromPileId, cardId }),
    [setChosen]
  );
  const clear = useCallback(() => setChosen(null), [setChosen]);
  return {
    tapMode,
    /** The tapped card, while tap mode is on and one is chosen. */
    chosen: tapMode ? chosen : null,
    choose,
    clear,
  };
}

/**
 * Where the card being moved may go, and playing a tapped card to a pile.
 * `actor` is null while there is no table to act at.
 */
export function useMoveTargets(actor: TableActor | null) {
  const choice = useCardChoice();
  const { active } = useDndContext();
  const tableIntents = useTableIntents();
  const card = movingCard(choice.tapMode, choice.chosen, active?.data.current);
  const mayDropOn = (toPileId: string) =>
    mayGoTo(tableIntents.legalMove, actor, card, toPileId);
  return {
    ...choice,
    card,
    mayDropOn,
    /**
     * Plays the tapped card to `toPileId` and clears the choice; false, and
     * nothing happens, when no card is tapped or it may not go there.
     */
    playTo(toPileId: string): boolean {
      if (!choice.chosen || !actor || !mayDropOn(toPileId)) return false;
      tableIntents.moveCard(actor, { ...choice.chosen, toPileId }, "click");
      choice.clear();
      return true;
    },
  };
}
