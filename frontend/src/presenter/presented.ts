import { atom, useAtomValue } from "jotai";
import { atomWithImmer } from "jotai-immer";
import type { GameView } from "../../../shared/schemas";

/**
 * What the presenter has put on the table, for the components that draw it.
 * Only the presenter's owner writes these (`hooks/useViewPresenter.ts`);
 * components read them through the hooks below.
 */
export const presentedViewAtom = atomWithImmer<GameView | null>(null);
export const transitionCardIdsAtom = atom<Set<number> | null>(null);
/** Of those, the cards travelling to another pile in the transition. */
export const movingCardIdsAtom = atom<Set<number> | null>(null);

/** The view the table shows now: the game as the presenter has reached it. */
export const usePresentedView = (): GameView | null =>
  useAtomValue(presentedViewAtom);

/** Whether a card takes part in the transition under way, and whether it travels. */
export function useCardMotion(cardId: number): {
  animates: boolean;
  travels: boolean;
} {
  const inTransition = useAtomValue(transitionCardIdsAtom);
  const moving = useAtomValue(movingCardIdsAtom);
  return {
    animates: inTransition?.has(cardId) ?? false,
    travels: moving?.has(cardId) ?? false,
  };
}
