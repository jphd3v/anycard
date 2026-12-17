import { expect, type Page } from "@playwright/test";
import type { ClientIntent, SavedGame } from "../../shared/schemas.js";

// Session modules read configuration on import; keep identity and saves off.
process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";

const { configureGameData } = await import("../../backend/src/game-data.js");
const { fsGameData } = await import("../../backend/src/game-data-fs.js");
const { loadAndValidateGameConfig } =
  await import("../../backend/src/game-config.js");
const state = await import("../../backend/src/state.js");
const { legalIntentsForPlayer } =
  await import("../../backend/src/rule-engine.js");
const { replayMoves } =
  await import("../../backend/src/session/intent-pipeline.js");
const { pileRole } = await import("../../backend/src/pile-role.js");
const { savedGameOf } =
  await import("../../backend/src/session/saved-games.js");

configureGameData(fsGameData);

/**
 * A game played from `seed` on the engine, at least `moves` moves in and
 * stopped on the first seat's turn, as the offline table saves it. Every seat
 * plays its first legal move that is not a pass nor cards it had to take
 * back, so the position is the same on every run; with the first seat to move, its bots wait and the table
 * settles once opened. A seat plays a move `prefer` picks before any other.
 */
export async function playedGame(
  rulesId: string,
  moves: number,
  seed = `PHONE-${rulesId}`,
  prefer?: (intent: ClientIntent, seat: string) => boolean
): Promise<SavedGame> {
  const initial = loadAndValidateGameConfig(rulesId, seed);
  const gameId = `${rulesId}-${seed}`;
  state.initGame({ ...initial, gameId });
  const [me, ...bots] = initial.players.map((player) => player.id);
  for (const seat of bots) state.setSeatBot(gameId, seat, true);
  // Some games make a seat take back cards it may not lay down yet; a seat
  // that always took the first move would lay them down again forever.
  const tried = new Set<string>();
  const layingOf = new Map<string, string>();
  try {
    for (let made = 0; made < moves + 200; made++) {
      const game = state.projectState(gameId)!;
      const events = state.getEvents(gameId);
      const roleOf = (pileId: string) => pileRole(game.piles[pileId]);
      const legal = (seat: string) =>
        legalIntentsForPlayer(game, events, seat).filter(
          (intent) => intent.type === "move" || intent.type === "action"
        );
      if (made >= moves && legal(me).length > 0) {
        return savedGameOf(gameId)!;
      }
      const seat = [me, ...bots].find((id) => legal(id).length > 0);
      if (!seat) throw new Error(`${rulesId}: no seat can move`);
      const intents = legal(seat);
      const pick =
        intents.find(
          (i) => prefer?.(i, seat) && !tried.has(JSON.stringify(i))
        ) ??
        intents.find(
          (i) =>
            !(i.type === "action" && /pass/i.test(i.action)) &&
            !tried.has(JSON.stringify(i))
        ) ??
        intents[0];
      if (pick.type === "move") {
        const from = roleOf(pick.fromPileId);
        const to = roleOf(pick.toPileId);
        if (from === "hand" && to === "laid") {
          layingOf.set(pick.toPileId, JSON.stringify(pick));
        }
        if (from === "laid" && to === "hand") {
          tried.add(layingOf.get(pick.fromPileId) ?? "");
        }
      }
      const { refused } = await replayMoves(gameId, [{ ...pick, gameId }]);
      if (refused) throw new Error(`${rulesId}: ${refused}`);
    }
    throw new Error(`${rulesId}: the first seat never got the turn back`);
  } finally {
    state.closeGame(gameId);
  }
}

/**
 * A game played from `seed` on the engine to its end, every seat playing its
 * first legal move, as the offline table saves it.
 */
export async function finishedGame(
  rulesId: string,
  seed: string
): Promise<SavedGame> {
  const initial = loadAndValidateGameConfig(rulesId, seed);
  const gameId = `local-${rulesId}-${seed}`;
  state.initGame({ ...initial, gameId });
  const seats = initial.players.map((player) => player.id);
  try {
    for (let made = 0; made < 5000; made++) {
      const game = state.projectState(gameId)!;
      if (game.winner !== null) return savedGameOf(gameId)!;
      const events = state.getEvents(gameId);
      const moves = seats.flatMap((seat) =>
        legalIntentsForPlayer(game, events, seat).filter(
          (intent) => intent.type === "move" || intent.type === "action"
        )
      );
      if (moves.length === 0) throw new Error(`${rulesId}: no seat can move`);
      const { refused } = await replayMoves(gameId, [{ ...moves[0], gameId }]);
      if (refused) throw new Error(`${rulesId}: ${refused}`);
    }
    throw new Error(`${rulesId}: the game never ended`);
  } finally {
    state.closeGame(gameId);
  }
}

/**
 * Opens `save` on the offline table as its first seat, and waits for the
 * phone's table unless `table` names the larger screens' one.
 */
export async function openSavedGame(
  page: Page,
  save: SavedGame,
  table: "role-table" | "game-table" = "role-table"
) {
  await page.goto("/?offline=1");
  await page.evaluate(
    (record) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open("anycard", 1);
        open.onupgradeneeded = () => {
          open.result.createObjectStore("games");
          open.result.createObjectStore("kept", { autoIncrement: true });
        };
        open.onsuccess = () => {
          const tx = open.result.transaction("games", "readwrite");
          tx.objectStore("games").put(record, record.gameId);
          tx.oncomplete = () => done();
          tx.onerror = () => fail(tx.error);
        };
      }),
    save
  );
  await page.goto(`/${save.rulesId}/${save.gameId}?offline=1`);
  // Without a remembered seat the player sits in the table's free seat.
  await expect(page.getByTestId(table)).toBeVisible();
}
