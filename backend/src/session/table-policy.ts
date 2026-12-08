import type { GameErrorCode } from "../../../shared/schemas.js";
import { phrase, type Text } from "../../../shared/phrase.js";
import { createRateLimit, isLoopbackAddress } from "../util/rate-limit.js";

/**
 * Who may send which table message, and how often, decided without a
 * transport: the socket adapter asks before it hands a message to the Table
 * host and turns a refusal into the message its connection hears. Neither
 * limit applies on the device, where the one player is the whole family; the
 * device's worker has no use for them, and this module keeps no platform
 * imports so that stays possible.
 */

/** What a refused message tells its sender, and through which event. */
export type Refusal =
  | { channel: "error"; message: Text; code?: GameErrorCode }
  | { channel: "status"; message: Text };

/**
 * Whether a message needs a family member when sign-in is on: every game
 * command except asking what a game is, which the sign-in screens need too.
 */
export function needsFamily(event: unknown): boolean {
  return (
    typeof event === "string" &&
    event.startsWith("game:") &&
    event !== "game:definition"
  );
}

export const FAMILY_REQUIRED: Refusal = {
  channel: "error",
  message: phrase("Sign in and join your family to play online."),
  code: "family-required",
};

export function createTablePolicy() {
  /** Every event a connection sends, whatever it is. */
  const events = createRateLimit(60, 10_000);
  /** Moves, per connection. */
  const intents = createRateLimit(10, 1000);
  /** New games: each holds memory until it is closed. */
  const starts = createRateLimit(5, 60_000);
  const startsPerAddress = createRateLimit(20, 60_000);
  /** Restarts, which rebuild a game from its start. */
  const resets = createRateLimit(10, 60_000);

  return {
    /** Counts one event of any kind; a refusal when the connection is flooding. */
    takeEvent(connectionId: string): Refusal | null {
      return events.take(connectionId)
        ? null
        : {
            channel: "error",
            message: phrase("Too many requests; wait a moment."),
          };
    },

    /** The per-kind limits for a table command, on top of `takeEvent`. */
    takeCommand(
      event: string,
      connectionId: string,
      address: string
    ): Refusal | null {
      if (event === "game:intent" && !intents.take(connectionId)) {
        return {
          channel: "status",
          message: phrase(
            "That was quick! Please wait a moment between moves."
          ),
        };
      }
      if (event === "game:start") {
        if (
          !starts.allows(connectionId) ||
          (!isLoopbackAddress(address) && !startsPerAddress.take(address))
        ) {
          return {
            channel: "error",
            message: phrase("Too many new games; wait a minute."),
          };
        }
        starts.record(connectionId);
      }
      if (
        (event === "game:reset" ||
          event === "game:reset-seed" ||
          event === "game:take-back") &&
        !resets.take(connectionId)
      ) {
        return {
          channel: "error",
          message: phrase("Too many restarts; wait a minute."),
        };
      }
      return null;
    },

    /** The connection has gone; its counts go with it. */
    forget(connectionId: string): void {
      for (const limit of [events, intents, starts, resets]) {
        limit.forget(connectionId);
      }
    },
  };
}

export type TablePolicy = ReturnType<typeof createTablePolicy>;
