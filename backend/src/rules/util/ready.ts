/**
 * The "Ready" step: a point where the game stops until every seat has
 * pressed one button, in turn, so everyone sees what has just happened (an
 * auction's contract, a count) or gets to set up (memorise cards, swap
 * cards) before play goes on. Bot seats press it as their only legal move.
 *
 * The rule module keeps `Record<seat, boolean>` in its own `rulesState`, and
 * does what is game-specific (checks, hiding cards, the next phase).
 */
import type { ActionGrid } from "../../../../shared/schemas.js";
import { phrase, type Text } from "../../../../shared/phrase.js";

/** The action id and label of the step's button. */
export const READY_ACTION = "ready";

export function emptyReady(order: readonly string[]): Record<string, boolean> {
  return Object.fromEntries(order.map((seat) => [seat, false]));
}

export function allReady(
  order: readonly string[],
  ready: Record<string, boolean>
): boolean {
  return order.every((seat) => ready[seat]);
}

/** The next seat after `current`, in `order`, that is not ready yet. */
export function nextUnready(
  order: readonly string[],
  ready: Record<string, boolean>,
  current: string
): string | null {
  if (order.length === 0) return null;
  const index = order.indexOf(current);
  if (index === -1) return order.find((seat) => !ready[seat]) ?? null;
  for (let i = 1; i <= order.length; i++) {
    const candidate = order[(index + i) % order.length]!;
    if (!ready[candidate]) return candidate;
  }
  return null;
}

export type ReadyPress =
  | { ok: false; reason: Text }
  | {
      ok: true;
      /** The seats that have pressed, this press included. */
      ready: Record<string, boolean>;
      /** The seat to press next; null when every seat has. */
      waitingFor: string | null;
    };

/**
 * Checks one seat's press and says where the step stands: a refusal (not
 * this seat's turn, already pressed), or the seats ready now and who is
 * waited for, `null` once everyone is. The game words its own refusals and
 * carries on from the result: the next phase or the seat to wait for.
 */
export function pressReady(press: {
  order: readonly string[];
  /** The seats ready so far; none when the step has just begun. */
  ready: Record<string, boolean> | undefined;
  seat: string;
  /** The seat whose turn it is, if any. */
  turn: string | null;
  /** A press needs the turn even when no seat holds it (else any seat may). */
  strictTurn: boolean;
  notYourTurn: Text;
  alreadyReady: Text;
}): ReadyPress {
  const { order, seat, turn } = press;
  if ((turn || press.strictTurn) && turn !== seat) {
    return { ok: false, reason: press.notYourTurn };
  }
  const ready = press.ready ?? emptyReady(order);
  if (ready[seat]) return { ok: false, reason: press.alreadyReady };
  const nextReady = { ...ready, [seat]: true };
  return {
    ok: true,
    ready: nextReady,
    waitingFor: allReady(order, nextReady)
      ? null
      : nextUnready(order, nextReady, seat),
  };
}

/** One quiet "Ready" button, for the seat whose turn it is. */
export function readyGrid(): ActionGrid {
  return {
    rows: 1,
    cols: 1,
    cells: [
      {
        id: READY_ACTION,
        label: phrase("Ready"),
        row: 0,
        col: 0,
        enabled: true,
        quiet: true,
      },
    ],
  };
}

/**
 * The same button in the bar, while a table that stays on screen, such as a
 * bidding table, has every cell disabled.
 */
export function readyInBar(grid: ActionGrid): ActionGrid {
  return {
    ...grid,
    cells: [
      ...grid.cells.map((cell) => ({ ...cell, enabled: false })),
      {
        id: READY_ACTION,
        label: phrase("Ready"),
        row: grid.rows,
        col: 0,
        enabled: true,
        bar: true,
      },
    ],
  };
}
