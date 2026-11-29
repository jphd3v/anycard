/**
 * Screenshots of real tables for design review, not a check.
 *
 *   npm run shots -- canasta:70 bridge:40 gin-rummy
 *
 * For each game (optionally to a move number, default 20, or to its end if
 * that comes first), bots play every
 * seat from a fixed seed on the offline table; the first seat is then handed
 * back to a person and the game is saved. A dev server and a headless browser
 * open that save offline at phone, tablet and laptop sizes, upright and on
 * their side, and write test-artifacts/table-shots/<game>-<size>.jpg. Also
 * shot: the game's open menu (<game>-menu-<size>) and Settings over it
 * (<game>-settings-<size>), and, for the first game, Home before and after
 * it was played, with "All your games" open, with the game's sheet open, and
 * with Settings open.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "@playwright/test";
import {
  configureGameData,
  fsGameData,
  playTo,
  putSave,
  waitForServer,
  type Save,
} from "./bot-saves.js";

const PORT = 5195;
const OUT = "test-artifacts/table-shots";
const SIZES = {
  "phone-small": { width: 360, height: 740, mobile: true },
  phone: { width: 390, height: 844, mobile: true },
  "phone-land": { width: 844, height: 390, mobile: true },
  tablet: { width: 820, height: 1180, mobile: true },
  "tablet-land": { width: 1180, height: 820, mobile: true },
  laptop: { width: 1440, height: 900, mobile: false },
};

const args = process.argv.slice(2);
const games = args.map((arg) => {
  const [rulesId, moves] = arg.split(":");
  return { rulesId, moves: Number(moves ?? 20) };
});
if (games.length === 0) {
  console.error("Usage: npm run shots -- <rulesId>[:moves] ...");
  process.exit(1);
}

configureGameData(fsGameData);
const saves: Save[] = [];
for (const { rulesId, moves } of games) {
  console.log(`${rulesId}: bots play ${moves} moves`);
  saves.push(await playTo(rulesId, moves));
}

fs.mkdirSync(OUT, { recursive: true });
const server = spawn("npx", ["vite", "--port", String(PORT), "--strictPort"], {
  cwd: "frontend",
  stdio: "ignore",
});
const base = `http://localhost:${PORT}`;
try {
  await waitForServer(base);
  const browser = await chromium.launch();
  for (const [index, save] of saves.entries()) {
    const shotName =
      games.filter((game) => game.rulesId === save.rulesId).length > 1
        ? `${save.rulesId}-${games[index].moves}`
        : save.rulesId;
    for (const [size, s] of Object.entries(SIZES)) {
      const context = await browser.newContext({
        viewport: { width: s.width, height: s.height },
        deviceScaleFactor: 1.5,
        isMobile: s.mobile,
        hasTouch: s.mobile,
        reducedMotion: "reduce",
        colorScheme: "dark",
      });
      const page = await context.newPage();
      await page.goto(`${base}/?offline=1`);
      await putSave(page, save);
      const shoot = async (name: string) => {
        const file = path.join(OUT, `${name}-${size}.jpg`);
        await page.screenshot({ path: file, type: "jpeg", quality: 60 });
        console.log(file);
      };
      const homeLoaded = () =>
        page
          .getByRole("heading", { name: "Loading games" })
          .waitFor({ state: "hidden" });
      const first = save === saves[0];
      if (first) {
        await page.reload();
        await page.getByTestId("game-list").waitFor();
        await homeLoaded();
        await shoot("home-first");
      }
      await page.goto(`${base}/${save.rulesId}/${save.gameId}?offline=1`);
      await page.getByTestId("game-table").waitFor();
      // Long enough for the deal and the moves to replay; bots may move on.
      await page.waitForTimeout(5000);
      await shoot(shotName);
      // A finished game's end sheet disables the menu; there is none to shoot.
      const menuOpened = await page
        .getByRole("button", { name: "Menu", exact: true })
        .click({ timeout: 3000 })
        .then(
          () => true,
          () => false
        );
      if (menuOpened) {
        await page.waitForTimeout(500);
        await shoot(`${shotName}-menu`);
        await page.getByText("Advanced options", { exact: true }).click();
        await page.waitForTimeout(200);
        await shoot(`${shotName}-menu-advanced`);
        await page.getByText("Advanced options", { exact: true }).click();
        await page.getByTestId("menu-settings").click();
        await page.getByTestId("settings-sheet").waitFor();
        await page.waitForTimeout(300);
        await shoot(`${shotName}-settings`);
      }
      if (first) {
        await page.goto(`${base}/?offline=1`);
        await page.getByTestId("home-continue").waitFor();
        await homeLoaded();
        await shoot("home");
        await page.getByTestId("all-my-games").click();
        await page.getByTestId("my-games-sheet").waitFor();
        await page.waitForTimeout(300);
        await shoot("home-my-games");
        await page.keyboard.press("Escape");
        await page.getByTestId(`game-tile:${save.rulesId}`).click();
        await page.getByTestId("play").waitFor();
        await page.waitForTimeout(300);
        await shoot("home-game-sheet");
        await page.keyboard.press("Escape");
        await page.getByTestId("account-button").click();
        await page.getByTestId("settings-sheet").waitFor();
        await page.waitForTimeout(300);
        await shoot("home-settings");
      }
      await context.close();
    }
  }
  await browser.close();
} finally {
  server.kill();
}
// Engine timers (bot pacing, announcements) may outlive the closed games.
process.exit(0);
