import { makeFunctionReference, type DefaultFunctionArgs } from "convex/server";
import type { CommandOutcome, ViewResult } from "../../../shared/online-table";
import type {
  ActiveGameSummary,
  ClientIntent,
  FamilyJoinAck,
  FamilyPerson,
  FamilyStatus,
  GameLogFetchAck,
  GameStartSuccessPayload,
  OpenTable,
} from "../../../shared/schemas";

/**
 * The Convex functions the app calls, by name. Naming them here keeps the
 * backend's code out of the frontend's build; `test/convex-api.test.ts`
 * checks that each name is a function the backend exports.
 */

type NoArgs = Record<string, never>;
const query = <Args extends DefaultFunctionArgs, Result>(name: string) =>
  makeFunctionReference<"query", Args, Result>(name);
const mutation = <Args extends DefaultFunctionArgs, Result>(name: string) =>
  makeFunctionReference<"mutation", Args, Result>(name);

export const convexApi = {
  family: {
    config: query<NoArgs, { anonymousSignIn: boolean }>("family:config"),
    me: query<NoArgs, string | null>("family:me"),
    status: query<NoArgs, FamilyStatus>("family:status"),
    people: query<NoArgs, FamilyPerson[]>("family:people"),
    join: mutation<{ code: string; name: string }, FamilyJoinAck>(
      "family:join"
    ),
  },
  history: {
    log: query<{ gameId: string }, GameLogFetchAck>("history:log"),
  },
  lobby: {
    openTables: query<NoArgs, OpenTable[]>("lobby:openTables"),
    myGames: query<NoArgs, ActiveGameSummary[]>("lobby:myGames"),
  },
  games: {
    view: query<{ gameId: string }, ViewResult>("games:view"),
    start: mutation<
      { rulesId: string; seed?: string; seatId?: string; bots?: boolean },
      GameStartSuccessPayload
    >("games:start"),
    join: mutation<{ gameId: string; seatId: string }, CommandOutcome>(
      "games:join"
    ),
    fillWithBots: mutation<{ gameId: string }, CommandOutcome>(
      "games:fillWithBots"
    ),
    setSeatBotFlag: mutation<
      { gameId: string; seatId: string; bot: boolean },
      CommandOutcome
    >("games:setSeatBotFlag"),
    submitIntent: mutation<{ intent: ClientIntent }, CommandOutcome>(
      "games:submitIntent"
    ),
    reset: mutation<{ gameId: string; seed?: string }, CommandOutcome>(
      "games:reset"
    ),
    takeBack: mutation<{ gameId: string }, CommandOutcome>("games:takeBack"),
  },
  presence: {
    heartbeat: mutation<{ sessionId: string; gameId?: string }, null>(
      "presence:heartbeat"
    ),
    disconnect: mutation<{ sessionId: string }, null>("presence:disconnect"),
  },
};
