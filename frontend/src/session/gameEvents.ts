import type {
  GameErrorPayload,
  GameStartSuccessPayload,
  GameStatusPayload,
  GameView,
  SeatStatusEvent,
} from "../../../shared/schemas";
import { english, type Text } from "../../../shared/phrase";
import type { ServerConnection } from "../connection/serverConnection";

export type GameEventHandlers = {
  onState(view: GameView): void;
  onStatus(status: GameStatusPayload): void;
  onSeats(seats: SeatStatusEvent): void;
  /** The server answered the last intent, whatever the answer. */
  onEvaluationComplete(): void;
  onGameStartSuccess(game: GameStartSuccessPayload): void;
  onGameEnded(): void;
  /** A `game:error`; the caller decides from its code how the session reacts. */
  onGameError(error: GameErrorPayload): void;
  /** Drop the optimistic move and show the last authoritative view again. */
  rollback(): void;
};

/** The server throttles `auth:refresh`; refusing one changes nothing the player can act on. */
const isIgnorableAuthRefreshError = (message: Text): boolean =>
  english(message).trim().toLowerCase() === "token refresh too frequent";

/**
 * Routes a connection's game events to the session. Any rejected intent and
 * any game error roll back the optimistic move: an error can answer the
 * intent just sent, and when it means the game is gone the rollback is
 * harmless because the game is cleared anyway.
 */
export function routeGameEvents(
  connection: ServerConnection,
  handlers: Partial<GameEventHandlers>
): () => void {
  return connection.subscribe((event) => {
    switch (event.name) {
      case "game:state":
        handlers.onState?.(event.payload);
        handlers.onEvaluationComplete?.();
        return;
      case "game:error":
        if (!isIgnorableAuthRefreshError(event.payload.message)) {
          handlers.onGameError?.(event.payload);
          handlers.rollback?.();
        }
        handlers.onEvaluationComplete?.();
        return;
      case "game:validation": {
        const result = event.payload;
        if (!result.valid) {
          handlers.onStatus?.({
            tone: "error",
            message: result.reason ?? "Invalid move",
            source: result.source ?? "engine",
          });
          handlers.rollback?.();
        }
        handlers.onEvaluationComplete?.();
        return;
      }
      case "game:invalid":
        handlers.rollback?.();
        handlers.onEvaluationComplete?.();
        return;
      case "game:seats":
        handlers.onSeats?.(event.payload);
        return;
      case "game:status":
        if (
          event.payload.tone === "error" &&
          isIgnorableAuthRefreshError(event.payload.message)
        ) {
          return;
        }
        handlers.onStatus?.(event.payload);
        return;
      case "game:start:success":
        handlers.onGameStartSuccess?.(event.payload);
        return;
      case "game:ended":
        handlers.onGameEnded?.();
        return;
    }
  });
}
