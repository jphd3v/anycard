import { isOver } from "../../../shared/outcome";
import type { GameView } from "../../../shared/schemas";
import { describeLifecycle } from "../../../shared/lifecycle";

/**
 * How many people a table still waits for before its first deal: its open
 * seats. Zero once dealt, and for games on the device, whose seats are
 * never open.
 */
export function playersWaitedFor(view: GameView): number {
  const { awaitingStart, isContinuation } = describeLifecycle(view);
  if (!awaitingStart || isContinuation || isOver(view)) return 0;
  return (view.seats ?? []).filter((seat) => seat.presence === "open").length;
}
