import type { GameView, LastAction, SeatStatusEvent } from "./schemas.js";
import type { Text } from "./phrase.js";

/**
 * What the online backend and its clients exchange for one table: the
 * reactive per-viewer snapshot and the outcome of each command.
 */

/** Why a command changed nothing, in the shape clients report. */
export type Rejection =
  | { kind: "error"; message: Text; code?: string }
  | { kind: "invalid"; reason: Text }
  | { kind: "engine"; message: string };

export type CommandOutcome = { ok: true } | ({ ok: false } & Rejection);

/** One recent change as a viewer sees it. */
export type ViewChange = {
  /** The state version right after the change. */
  version: number;
  /** The version the change started from. */
  from: number;
  viewEvents: unknown[];
  fatalErrors: NonNullable<GameView["lastFatalErrors"]>;
};

/** Everything a client shows of one table, for the signed-in viewer. */
export type TableSnapshot = {
  /** The view without its last-change fields, which `changes` carries. */
  view: GameView & { stateVersion: number };
  /** The state version the view shows. */
  version: number;
  /** How often the game started again from its deal; versions restart then. */
  restarts: number;
  /** The last few changes, oldest first, so a client animates what it missed. */
  changes: ViewChange[];
  /** The newest change's action, for its bubble. */
  lastAction?: LastAction;
  seats: SeatStatusEvent;
  /** The viewer's own seat, if they hold one. */
  seatId: string | null;
  /** The latest message for everyone at the table, with its own id. */
  notice?: { id: number; message: Text };
};

/** How often an open app tells the backend it is still here. */
export const PRESENCE_HEARTBEAT_MS = 30_000;

export type ViewResult =
  | { ok: true; snapshotJson: string }
  | { ok: false; code: string; message: Text };
