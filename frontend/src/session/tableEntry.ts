import type { GameView, OpenTable, SeatStatus } from "../../../shared/schemas";
import type { ServerConnectionState } from "../state";
import { gameWords } from "../i18n/gameText";
import { botTableReadyToDeal } from "./botDeal";
import { firstFreeSeat } from "./freeSeat";

/**
 * Arriving at a table, in one lifecycle: the rules (whether to deal at once,
 * where Play leads, whether a link to a game seats the visitor) and
 * `createTableEntry`, which carries them out, so the app only renders what
 * the entry says.
 */

/**
 * A game against bots deals when its table first shows, so the player sees
 * the cards fly: once its layout is in, since without one there are no cards
 * on screen to move. That is also when one left before its first deal is
 * opened again. Each game is looked at once, so a restart, which deals by
 * itself, is not dealt twice.
 */
export type FirstDealWatch = {
  /** True when the caller should start the game's first deal now. */
  check(input: {
    gameId: string | null;
    view: GameView | null;
    seatId: string | null;
    tableDrawn: boolean;
  }): boolean;
};

export function createFirstDealWatch(): FirstDealWatch {
  let looked: string | null = null;
  return {
    check({ gameId, view, seatId, tableDrawn }) {
      if (!gameId) looked = null;
      if (!gameId || !view || !seatId || view.gameId !== gameId) return false;
      if (!tableDrawn || looked === gameId) return false;
      looked = gameId;
      return botTableReadyToDeal(view, seatId);
    },
  };
}

export type PlayRoute = "wait" | "bots" | "family";

/**
 * Play waits while the app is still connecting (a server waking up), then
 * opens a family table for a member, or runs the game against bots on this
 * device for anyone else and whenever the server cannot be reached.
 */
export function playRoute(input: {
  isOffline: boolean;
  connection: ServerConnectionState;
  familyKnown: boolean;
  /** The family's open tables; null when this player has no family to play with. */
  openTables: readonly OpenTable[] | null;
}): PlayRoute {
  const { isOffline, connection, familyKnown, openTables } = input;
  const decided = connection === "online" && familyKnown;
  if (!isOffline && connection !== "offline" && !decided) return "wait";
  if (isOffline || connection === "offline" || openTables === null) {
    return "bots";
  }
  return "family";
}

/** The game a link opened, as a table for someone without a seat in it. */
export function linkedTable(input: {
  joinSheet: boolean;
  gameId: string | null;
  seatsGameId: string | null;
  rulesId: string | null;
  gameName: string | null;
  seats: readonly SeatStatus[];
}): OpenTable | null {
  const { joinSheet, gameId, seatsGameId, rulesId, gameName, seats } = input;
  if (!joinSheet || !gameId || seatsGameId !== gameId) return null;
  return {
    gameId,
    rulesId: rulesId ?? "",
    gameName: gameName || "Game",
    seats: seats.map((seat) => ({
      seatId: seat.playerId,
      name: gameWords(null, seat.name ?? seat.playerId),
      holder: seat.bot
        ? null
        : (seat.ownerLabel ?? (seat.occupied ? "Someone" : null)),
      isBot: seat.bot,
    })),
  };
}

/**
 * A link to a game without a seat in it sits down in its first free seat; a
 * full table says so and goes Home.
 */
export function linkedEntry(
  table: OpenTable
): { kind: "sit"; seatId: string } | { kind: "full" } {
  const seatId = firstFreeSeat(table);
  return seatId ? { kind: "sit", seatId } : { kind: "full" };
}

/** What the entry watches, handed to it whenever any of it changes. */
export type EntryInputs = {
  isOffline: boolean;
  connection: ServerConnectionState;
  familyKnown: boolean;
  openTables: readonly OpenTable[] | null;
  gameId: string | null;
  view: GameView | null;
  seatId: string | null;
  /** Whether the table's layout is drawn, so cards on screen can fly. */
  tableDrawn: boolean;
  /** The game a link opened, while the visitor has no seat in it. */
  linked: OpenTable | null;
};

/** What the entry does to the world; the app and the tests each supply them. */
export type EntryPorts = {
  playAgainstBots(
    rulesId: string,
    seed: string | undefined,
    online: boolean
  ): void;
  openFamilyTable(rulesId: string, seatId: string, seed?: string): void;
  joinTable(gameId: string, rulesId: string, seatId: string): void;
  /** Stops opening a table that has not appeared yet. */
  cancelStart(): void;
  /** The first seat of a game, where its player sits down at a family table. */
  firstSeatOf(rulesId: string): Promise<string | undefined>;
  startFirstDeal(view: GameView, seatId: string): void;
  /** A link led to a table with no free seat. */
  tableFull(): void;
  /** A family table could not be opened. */
  openFailed(error: unknown): void;
};

export type TableEntry = {
  /** Play was pressed: opens the game as soon as the route is known. */
  play(rulesId: string, seed?: string): void;
  /** The player gave up waiting for a table to open. */
  cancel(): void;
  /** Takes in what changed and does whatever is now due. */
  sync(inputs: EntryInputs): void;
  /** Whether Play is waiting for a route (the server still waking up). */
  waiting(): boolean;
  subscribe(listener: () => void): () => void;
};

export function createTableEntry(ports: EntryPorts): TableEntry {
  const firstDeal = createFirstDealWatch();
  const listeners = new Set<() => void>();
  let pending: { rulesId: string; seed?: string } | null = null;
  let inputs: EntryInputs | null = null;
  let linkedKey: string | null = null;

  const setPending = (next: typeof pending) => {
    pending = next;
    for (const listener of listeners) listener();
  };

  const step = () => {
    if (!inputs) return;
    const { view, gameId, seatId, tableDrawn } = inputs;
    if (
      firstDeal.check({ gameId, view, seatId, tableDrawn }) &&
      view &&
      seatId
    ) {
      ports.startFirstDeal(view, seatId);
    }

    // A link is acted on once per table, and again if it comes back.
    const entry = inputs.linked ? linkedEntry(inputs.linked) : null;
    const key = inputs.linked
      ? `${inputs.linked.gameId}|${inputs.linked.rulesId}|${entry?.kind === "sit" ? entry.seatId : ""}`
      : null;
    if (key !== linkedKey) {
      linkedKey = key;
      if (inputs.linked && entry) {
        if (entry.kind === "sit") {
          ports.joinTable(
            inputs.linked.gameId,
            inputs.linked.rulesId,
            entry.seatId
          );
        } else {
          ports.tableFull();
        }
      }
    }

    if (!pending) return;
    const { rulesId, seed } = pending;
    const route = playRoute(inputs);
    if (route === "wait") return;
    setPending(null);
    if (route === "bots") {
      ports.playAgainstBots(rulesId, seed, !inputs.isOffline);
      return;
    }
    // The table opens with this player in its first seat; they may move to
    // another open seat before the deal.
    ports
      .firstSeatOf(rulesId)
      .then((first) => {
        if (first) ports.openFamilyTable(rulesId, first, seed);
      })
      .catch((error: unknown) => ports.openFailed(error));
  };

  return {
    play(rulesId, seed) {
      setPending({ rulesId, seed });
      step();
    },
    cancel() {
      setPending(null);
      ports.cancelStart();
    },
    sync(next) {
      inputs = next;
      step();
    },
    waiting: () => pending !== null,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
