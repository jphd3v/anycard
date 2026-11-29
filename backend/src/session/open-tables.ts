import { isOver } from "../../../shared/outcome.js";
import type { OpenTable } from "../../../shared/schemas.js";
import { describeLifecycle } from "../../../shared/lifecycle.js";
import { getAllGameIds, projectState } from "../state.js";
import { submitIntent } from "./intent-pipeline.js";
import { holderOf } from "./seat-holders.js";

/**
 * Tables with people that still have room: someone sat down and at least one
 * seat is open. The family sees them on Home and joins with one tap; a table
 * deals by itself once its last seat is taken or given to a bot.
 */

type GameState = NonNullable<ReturnType<typeof projectState>>;

const isOpen = (gameId: string, seat: GameState["players"][number]) =>
  !seat.bot && !holderOf(gameId, seat.id);

function hasPeople(gameId: string, state: GameState): boolean {
  return state.players.some((seat) => !!holderOf(gameId, seat.id));
}

export function openTable(gameId: string): OpenTable | null {
  const state = projectState(gameId);
  if (!state || isOver(state) || !hasPeople(gameId, state)) return null;
  if (!state.players.some((seat) => isOpen(gameId, seat))) return null;
  return {
    gameId,
    rulesId: state.rulesId,
    gameName: state.gameName,
    seats: state.players.map((seat) => ({
      seatId: seat.id,
      name: seat.name ?? seat.id,
      holder: holderOf(gameId, seat.id)?.name ?? null,
      isBot: seat.bot,
    })),
  };
}

export function openTables(): OpenTable[] {
  return getAllGameIds()
    .map(openTable)
    .filter((table): table is OpenTable => table !== null);
}

/**
 * Deals a table with people once every seat is taken or a bot's: after the
 * last person sits down (`minPeople` 2, so a game against bots is left to its
 * player's own deal, once their table shows the cards flying), or when
 * someone fills the empty seats with bots. Only the first deal: later ones
 * follow the game's own Next round.
 */
export async function dealWhenFull(
  gameId: string,
  minPeople: number
): Promise<boolean> {
  const state = projectState(gameId);
  if (!state || isOver(state)) return false;
  const { awaitingStart, isContinuation } = describeLifecycle(state);
  if (!awaitingStart || isContinuation) return false;
  if (state.players.some((seat) => isOpen(gameId, seat))) return false;
  const people = state.players.filter((seat) => holderOf(gameId, seat.id));
  if (people.length < Math.max(1, minPeople)) return false;
  const dealer = people[0];
  const outcome = await submitIntent({
    type: "action",
    gameId,
    playerId: dealer.id,
    action: "start-game",
  });
  return outcome.ok;
}
