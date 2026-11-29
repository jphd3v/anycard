import { z } from "zod";
import type { SavedGame } from "../../../shared/schemas.js";
import { getIdentityClient } from "../identity/supabase-identity.js";
import { keepGames } from "../session/kept-games.js";
import {
  holdersOf,
  onHoldersChanged,
  restore as restoreHolders,
} from "../session/seat-holders.js";

/**
 * Online games are kept like games on a device (docs/adr/0006, through
 * session/kept-games.ts), restored when the server starts. Which family
 * member sits in which seat is saved beside the game, so members get their
 * seats back.
 */

/** A family member's seat in a saved game. */
export type SavedMember = { seatId: string; userId: string; name: string };

export type OnlineSaveStore = {
  /** Records of games not finished yet, as stored, with their members. */
  listUnfinished(): Promise<
    { id: string; save: unknown; members?: SavedMember[] }[]
  >;
  put(save: SavedGame, members: SavedMember[]): Promise<void>;
  /** Keeps a copy of a record, as stored, that nothing overwrites. */
  keep(gameId: string, record: unknown): Promise<void>;
};

function membersOf(gameId: string): SavedMember[] {
  return holdersOf(gameId).flatMap(({ seatId, holder }) =>
    holder.userId ? [{ seatId, userId: holder.userId, name: holder.name }] : []
  );
}

export type OnlineSavesOptions = {
  /** A restored game is back in memory. */
  onRestored?: (gameId: string) => void;
  onSaved?: (gameId: string, savedAt: string) => void;
};

/** Restores unfinished games, then saves every change; returns the stop. */
export async function startOnlineSaves(
  store: OnlineSaveStore,
  options: OnlineSavesOptions = {}
): Promise<() => void> {
  const keeper = keepGames(
    {
      put: (save) => store.put(save, membersOf(save.gameId)),
      keep: (gameId, record) => store.keep(gameId, record),
    },
    {
      onSaved: options.onSaved,
      onSaveFailed: (gameId, error) =>
        console.error("[saves] Failed to save", gameId, error),
    }
  );

  let restored = 0;
  for (const record of await store.listUnfinished()) {
    const outcome = await keeper.restore(record.save, (save) =>
      restoreHolders(save.gameId, record.members ?? [])
    );
    if (!outcome.ok) {
      if (outcome.reason === "failed") {
        console.warn("[saves] Failed to restore", record.id, outcome.error);
      } else {
        console.warn(
          "[saves] Keeping a game this version can't read",
          record.id
        );
      }
      continue;
    }
    if (outcome.applied < outcome.total) {
      console.warn(
        "[saves] %s continues from move %d of %d; the full record is kept in anycard.kept_games",
        outcome.gameId,
        outcome.applied,
        outcome.total
      );
    }
    options.onRestored?.(outcome.gameId);
    restored += 1;
  }
  console.log(`[saves] Restored ${restored} online game(s).`);

  const stopHolders = onHoldersChanged(keeper.save);
  return () => {
    keeper.stop();
    stopHolders();
  };
}

/** Online games in Supabase's `anycard.games`, through the secret-key client. */
export async function supabaseOnlineSaveStore(): Promise<OnlineSaveStore> {
  const client = getIdentityClient();
  if (!client) throw new Error("Saving online games needs Supabase settings");
  const games = () => client.schema("anycard").from("games");
  const gamePlayers = () => client.schema("anycard").from("game_players");
  const keptGames = () => client.schema("anycard").from("kept_games");

  for (const [table, query] of [
    ["games", games()],
    ["kept_games", keptGames()],
  ] as const) {
    const probe = await query.select("id").limit(1);
    if (probe.error) {
      throw new Error(
        `Can't reach anycard.${table} (${probe.error.message}). Apply the Supabase migrations and expose the anycard schema to the Data API.`
      );
    }
  }

  return {
    async listUnfinished() {
      const { data, error } = await games()
        .select("id, save, game_players(seat_id, player_id, players(name))")
        .eq("finished", false);
      if (error)
        throw new Error(`Listing saved games failed: ${error.message}`);
      return StoredGamesSchema.parse(data ?? []).map((row) => ({
        id: row.id,
        save: row.save,
        members: (row.game_players ?? []).map((member) => ({
          seatId: member.seat_id,
          userId: member.player_id,
          name: nameOf(member.players) ?? "Family member",
        })),
      }));
    },
    async put(save, members) {
      const { error } = await games().upsert({
        id: save.gameId,
        rules_id: save.rulesId,
        save,
        finished: save.finished,
        saved_at: save.savedAt,
      });
      if (error)
        throw new Error(`Saving ${save.gameId} failed: ${error.message}`);
      await putMembers(save.gameId, members);
    },
    async keep(gameId, record) {
      const { error } = await keptGames().insert({
        game_id: gameId,
        save: record,
      });
      if (error) throw new Error(`Keeping ${gameId} failed: ${error.message}`);
    },
  };

  /** The game's rows in game_players become exactly `members`. */
  async function putMembers(
    gameId: string,
    members: SavedMember[]
  ): Promise<void> {
    if (members.length > 0) {
      const { error } = await gamePlayers().upsert(
        members.map((member) => ({
          game_id: gameId,
          seat_id: member.seatId,
          player_id: member.userId,
        }))
      );
      if (error)
        throw new Error(`Saving ${gameId}'s seats failed: ${error.message}`);
    }
    const held = members.map((member) => member.seatId);
    let stale = gamePlayers().delete().eq("game_id", gameId);
    if (held.length > 0) {
      stale = stale.not(
        "seat_id",
        "in",
        `(${held.map((id) => `"${id}"`).join(",")})`
      );
    }
    const { error } = await stale;
    if (error)
      throw new Error(`Saving ${gameId}'s seats failed: ${error.message}`);
  }
}

const PlayerNameSchema = z.object({ name: z.string() });

/** A game row with its seats; PostgREST may nest the player as one or a list. */
const StoredGamesSchema = z.array(
  z.object({
    id: z.string(),
    save: z.unknown(),
    game_players: z
      .array(
        z.object({
          seat_id: z.string(),
          player_id: z.string(),
          players: z
            .union([PlayerNameSchema, z.array(PlayerNameSchema)])
            .nullable(),
        })
      )
      .optional(),
  })
);

function nameOf(
  player: { name: string } | { name: string }[] | null
): string | undefined {
  return Array.isArray(player) ? player[0]?.name : player?.name;
}
