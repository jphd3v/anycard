import { useDroppable } from "@dnd-kit/core";
import type { GameView } from "../../../shared/schemas";
import { useMoveTargets } from "./moveGesture";

/**
 * The middle of a small table as one target: while the card being played
 * may go to only one of the middle's piles, a tap or a drop anywhere in the
 * middle plays it there, as a card is put down on a real table. When it may
 * go to several, the piles themselves must be aimed at.
 */
export function useMiddleTarget(
  view: GameView,
  seatId: string,
  pileIds: readonly string[],
  targetId = "middle-target"
) {
  const gesture = useMoveTargets({ view, seatId });
  const targets = gesture.card ? pileIds.filter(gesture.mayDropOn) : [];
  const target = targets.length === 1 ? targets[0] : null;

  const { setNodeRef, isOver } = useDroppable({
    id: targetId,
    disabled: !target,
    data: { pileId: target },
  });

  const onClick = () => {
    if (target) gesture.playTo(target);
  };

  return { setNodeRef, onClick, target, isOver };
}
