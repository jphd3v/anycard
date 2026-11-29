import { isOver } from "../../../shared/outcome.js";
import type {
  ClientIntent,
  GameErrorCode,
  GameState,
  Player,
  SeatStatusEvent,
} from "../../../shared/schemas.js";
import { loadAndValidateGameConfig } from "../game-config.js";
import { initGame } from "../state.js";
import type { IntentAuthorizer } from "./intent-pipeline.js";
import { phrase, type Text } from "../../../shared/phrase.js";

/**
 * The table's decisions, apart from who is connected: creating a game, who
 * may act for a seat, who may sit in or hand over a seat, and what the seat
 * picture shows. Seating and Table actions call them after checking that the
 * requester is at the table, and supply who sits where.
 */

export type TableRefusal = {
  ok: false;
  message: Text;
  code?: GameErrorCode;
  /** The requester's seat picture is stale; resend it. */
  resendSeats?: boolean;
};

/** Loads the game's initial state under the given id and stores it. */
export function createGame(
  rulesId: string,
  seed: string | undefined,
  gameId: string
): GameState {
  const state: GameState = {
    ...loadAndValidateGameConfig(rulesId, seed),
    gameId,
  };
  initGame(state);
  return state;
}

/**
 * Whether the person in `seatId` may submit `intent`, decided against the
 * pre-move state. Anyone seated may start the game; otherwise a player acts
 * only for their own seat, and nobody acts for a backend-AI seat.
 */
export function authorizeSeatIntent(
  state: GameState,
  seatId: string,
  intent: ClientIntent
): ReturnType<IntentAuthorizer> {
  if (intent.type === "action" && intent.action === "start-game") {
    return { ok: true, intent };
  }
  const seat = state.players.find((player) => player.id === intent.playerId);
  if (!seat) {
    return {
      ok: false,
      message: phrase("Seat not found"),
      code: "join-rejected",
    };
  }
  if (seat.bot) {
    return { ok: false, message: phrase("A bot is playing this seat.") };
  }
  if (seat.id !== seatId) {
    return { ok: false, message: phrase("Not allowed to act for this seat") };
  }
  return { ok: true, intent };
}

/** Why a person may not sit in `seatId`, or null if the seat can be taken. */
export function refuseSeatTaking(
  state: GameState,
  seatId: string
): TableRefusal | null {
  const seat = state.players.find((player) => player.id === seatId);
  if (!seat) {
    return {
      ok: false,
      message: phrase("Player seat not recognized"),
      code: "join-rejected",
    };
  }
  if (seat.bot) {
    return {
      ok: false,
      message: phrase("A bot is playing this seat."),
      code: "join-rejected",
      resendSeats: true,
    };
  }
  return null;
}

/**
 * Why `seatId` may not be handed to a bot (`bot`) or back to people, or null
 * if it may. A finished game keeps its seats, a table keeps at least one seat
 * for a person, and a bot never takes a seat someone is sitting in
 * (`occupied`).
 */
export function refuseBotChange(
  state: GameState,
  change: { seatId: string; bot: boolean; occupied: boolean }
): Text | null {
  const { seatId, bot, occupied } = change;
  if (isOver(state)) return phrase("Cannot set AI seat after game end");
  if (!state.players.some((player) => player.id === seatId)) {
    return phrase("Seat not found");
  }
  if (!bot) return null;
  if (state.players.every((player) => player.id === seatId || player.bot)) {
    return phrase("At least one seat needs a person.");
  }
  if (occupied) {
    return phrase("Someone is sitting there, so a bot can't take the seat.");
  }
  return null;
}

/** What everyone at the table sees about its seats. */
export function seatStatusOf(
  state: GameState,
  occupancy: {
    isOccupied: (player: Player) => boolean;
    ownerLabel?: (seatId: string) => string | undefined;
  }
): SeatStatusEvent {
  return {
    gameId: state.gameId,
    seed: state.seed,
    seats: state.players.map((player) => {
      const ownerLabel = occupancy.ownerLabel?.(player.id);
      return {
        playerId: player.id,
        name: player.name,
        occupied: occupancy.isOccupied(player),
        ...(ownerLabel !== undefined ? { ownerLabel } : {}),
        bot: player.bot,
      };
    }),
  };
}
