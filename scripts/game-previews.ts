/**
 * Each game's preview for Home: a real table, played by bots from a fixed
 * seed, photographed small.
 *
 *   npm run previews                 every game, 12 cards played
 *   npm run previews -- bridge:40    some games, to a chosen card
 *
 * Writes rules/<rulesId>/preview.jpg. The same seed and moves give the same
 * table, so a preview changes only when the game or the table's look does.
 */
import { spawn } from "node:child_process";
import { chromium } from "@playwright/test";
import {
  configureGameData,
  fsGameData,
  playTo,
  putSave,
  waitForServer,
} from "./bot-saves.js";

const { listGames } = await import("../backend/src/game-definitions.js");

const PORT = 5196;
const DEFAULT_MOVES = 12;
// Drawn at a laptop's size and shrunk, so the cards keep their proportions.
const VIEWPORT = { width: 800, height: 500 };
const SCALE = 0.6;

configureGameData(fsGameData);
const args = process.argv.slice(2);
const games = (
  args.length > 0 ? args : listGames().map((game: { id: string }) => game.id)
).map((arg: string) => {
  const [rulesId, moves] = arg.split(":");
  return { rulesId, moves: Number(moves ?? DEFAULT_MOVES) };
});

const server = spawn("npx", ["vite", "--port", String(PORT), "--strictPort"], {
  cwd: "frontend",
  stdio: "ignore",
});
const base = `http://localhost:${PORT}`;
try {
  await waitForServer(base);
  const browser = await chromium.launch();
  for (const { rulesId, moves } of games) {
    const started = Date.now();
    console.log(`${rulesId}: bots play ${moves} cards`);
    const save = await playTo(rulesId, moves, { cardMoves: true });
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: SCALE,
      reducedMotion: "reduce",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    await page.goto(`${base}/?offline=1`);
    await putSave(page, save);
    await page.goto(`${base}/${rulesId}/${save.gameId}?offline=1`);
    const table = page.getByTestId("game-table");
    await table.waitFor();
    await page.locator('[data-table-settled="true"]').waitFor();
    // Bots may take their turn after the replay; let it land and settle.
    await page.waitForTimeout(1500);
    await page.locator('[data-table-settled="true"]').waitFor();
    // The table alone: no menu button or turn bar over it.
    await page.addStyleTag({
      content:
        '#tutorial-menu-btn, [data-testid="turn-bar"] { display: none !important; }',
    });
    const file = `rules/${rulesId}/preview.jpg`;
    await page
      .locator(".game-table")
      .screenshot({ path: file, type: "jpeg", quality: 72 });
    console.log(`${file} (${Math.round((Date.now() - started) / 1000)} s)`);
    await context.close();
  }
  await browser.close();
} finally {
  server.kill();
}
// Engine timers (bot pacing, announcements) may outlive the closed games.
process.exit(0);
