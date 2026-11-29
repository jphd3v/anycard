/**
 * Saved games played by bots on the offline table, for scripts that
 * photograph real tables (`npm run shots`, `npm run previews`).
 */
import fs from "node:fs";
import type { Page } from "@playwright/test";
import type { GameView } from "../shared/schemas.js";

process.env.SUPABASE_IDENTITY_ENABLED = "false";
process.env.SUPABASE_AUTOSAVE_ENABLED = "false";
const { configureGameData } = await import("../backend/src/game-data.js");
const { fsGameData } = await import("../backend/src/game-data-fs.js");
const { createLocalTable } =
  await import("../frontend/src/worker/localTable.js");
const { closeGame } = await import("../backend/src/state.js");

export type Save = {
  gameId: string;
  rulesId: string;
  moves: unknown[];
  finished: boolean;
};

export const pause = (ms: number) =>
  new Promise((done) => setTimeout(done, ms));

/**
 * Plays `moves` moves: the first seat starts the deal and plays its first
 * legal move each turn, bots play the rest. Returns the save at that point.
 * With `cardMoves`, only moved cards count, not calls such as bids.
 */
export async function playTo(
  rulesId: string,
  moves: number,
  { cardMoves = false } = {}
): Promise<Save> {
  let latest: Save | null = null;
  let view: GameView | null = null;
  let gameId = "";
  const table = createLocalTable(
    (name, payload) => {
      if (name === "game:start:success")
        gameId = (payload as { gameId: string }).gameId;
      if (name === "game:state") view = payload as GameView;
    },
    {
      saves: {
        get: async () => undefined,
        put: async (save) => {
          latest = save;
        },
        keep: async () => {},
      },
    }
  );
  table.command("game:start", [rulesId, `SHOTS-${rulesId}`]);
  const startBy = Date.now() + 30_000;
  while (!gameId) {
    if (Date.now() > startBy)
      throw new Error(`${rulesId}: the game did not start`);
    await pause(50);
  }
  const initial = JSON.parse(
    fs.readFileSync(`rules/${rulesId}/${rulesId}.initial-state.json`, "utf8")
  ) as { players: { id: string }[] };
  const me = initial.players[0].id;
  table.command("game:join", [{ gameId, playerId: me }]);
  const deadline = Date.now() + 300_000;
  let answered: GameView | null = null;
  const made = () => {
    const all = (latest as Save | null)?.moves ?? [];
    return cardMoves
      ? all.filter((move) => (move as { type?: string }).type === "move").length
      : all.length;
  };
  const finished = () => (latest as Save | null)?.finished === true;
  while (made() < moves && !finished() && Date.now() < deadline) {
    await pause(150);
    const shown = view as GameView | null;
    const legal = shown?.legalIntents ?? [];
    if (legal.length && shown !== answered) {
      answered = shown;
      const pick =
        legal.find((i) => !(i.type === "action" && /pass/i.test(i.action))) ??
        legal[0];
      table.command("game:intent", [{ ...pick, gameId }]);
    }
  }
  // Stop the game, or its bots keep playing alongside the next game's.
  closeGame(gameId);
  const save = latest as Save | null;
  if (!save) throw new Error(`${rulesId}: no moves were made`);
  return cardMoves ? save : { ...save, moves: save.moves.slice(0, moves) };
}

export async function waitForServer(url: string) {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await pause(500);
  }
  throw new Error(`The dev server did not start at ${url}`);
}

/** Writes a save into the page's IndexedDB, where the offline table finds it. */
export function putSave(page: Page, save: Save): Promise<void> {
  return page.evaluate(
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
}

export { configureGameData, fsGameData };
