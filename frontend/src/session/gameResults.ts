import { outcomeOf, seatResult } from "../../../shared/outcome";
import type { GameView } from "../../../shared/schemas";
import type { RecentGameEntry } from "./gameSession";
import { isOnDevice } from "../connection/gamePlace";

/**
 * How one finished game went for the viewer. Kept apart from the games
 * themselves, so a result still counts after its game is deleted.
 */
export type GameResult = {
  gameId: string;
  rulesId: string;
  where: "device" | "online";
  result: "win" | "loss" | "tie";
  /** When the viewer saw the game end. */
  at: number;
};

export type Tally = Record<GameResult["result"], number>;

/**
 * The results with this game's added, once it has ended for the viewer's
 * seat; the same list while it is on, already counted, the seat is not at
 * the table, or the result names no seat.
 */
export function recordResult(
  results: GameResult[],
  entry: Pick<RecentGameEntry, "gameId" | "rulesId" | "lastPlayerId">,
  view: Pick<GameView, "gameId" | "winner" | "outcome"> & {
    seats?: ReadonlyArray<{ seatId: string }>;
  },
  now: number
): GameResult[] {
  if (view.gameId !== entry.gameId) return results;
  if (results.some((known) => known.gameId === entry.gameId)) return results;
  const outcome = outcomeOf(view);
  if (!outcome) return results;
  const seats = view.seats?.map((seat) => seat.seatId) ?? [];
  if (!seats.includes(entry.lastPlayerId)) return results;
  const result = seatResult(outcome, entry.lastPlayerId, seats);
  if (result === "unknown") return results;
  return [
    ...results,
    {
      gameId: entry.gameId,
      rulesId: entry.rulesId,
      where: isOnDevice(entry.gameId) ? "device" : "online",
      result,
      at: now,
    },
  ];
}

const none = (): Tally => ({ win: 0, loss: 0, tie: 0 });

/** The results counted together, by where they were played, and by game. */
export function tallyResults(results: readonly GameResult[]): {
  all: Tally;
  device: Tally;
  online: Tally;
  /** Each game's tally, the most played first. */
  byGame: Map<string, Tally>;
} {
  const all = none();
  const device = none();
  const online = none();
  const byGame = new Map<string, Tally>();
  for (const { rulesId, where, result } of results) {
    all[result] += 1;
    (where === "device" ? device : online)[result] += 1;
    const game = byGame.get(rulesId) ?? none();
    game[result] += 1;
    byGame.set(rulesId, game);
  }
  const played = (tally: Tally) => tally.win + tally.loss + tally.tie;
  return {
    all,
    device,
    online,
    byGame: new Map([...byGame].sort(([, a], [, b]) => played(b) - played(a))),
  };
}
