import { test, expect, type Page } from "@playwright/test";
import {
  assertNoConsoleErrors,
  DEFAULT_SEED,
  exitGameViaMenu,
  gameIdOf,
  joinFamily,
  openFamilyTable,
  openGame,
  seedLocalStorage,
  trackConsoleMessages,
} from "./helpers";

// Tests: frontend/src/components/Home/HomeScreen.tsx

const MINUTE = 60_000;

const kept = (
  gameId: string,
  minutesAgo: number,
  progress?: { turn: "you" | "them"; finished: boolean }
) => ({
  gameId,
  rulesId: "briscola",
  lastPlayerId: "P1",
  lastJoinedAt: Date.now() - minutesAgo * MINUTE,
  ...(progress
    ? { progress: { ...progress, at: Date.now() - minutesAgo * MINUTE } }
    : {}),
});

async function listedStates(page: Page): Promise<string[]> {
  await page.getByTestId("all-my-games").click();
  const sheet = page.getByRole("dialog", { name: "Your games" });
  await expect(sheet).toBeVisible();
  return sheet.locator('[data-testid^="my-game:"]').allInnerTexts();
}

test("with no games, Home starts at the games and has no family section offline", async ({
  page,
}) => {
  const consoleMessages = trackConsoleMessages(page);
  await page.goto("/?offline=1");
  await expect(page.getByTestId("game-list")).toBeVisible();
  await expect(page.getByTestId("home-continue")).toHaveCount(0);
  await expect(page.getByTestId("all-my-games")).toHaveCount(0);
  await expect(page.getByTestId("family-sign-in")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Around now" })).toHaveCount(
    0
  );
  assertNoConsoleErrors(consoleMessages);
});

test("the catalogue is text only, its picture opens with the game, and the header carries a mark", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  await expect(page.locator(".home .logo-mark")).toBeVisible();
  const tile = page.getByTestId("game-tile:bridge");
  await expect(tile).toBeVisible();
  await expect(tile.locator(".game-preview")).toHaveCount(0);
  await tile.click();
  await expect(
    page.getByTestId("game-sheet").locator(".game-preview-large")
  ).toBeVisible();
});

test("stars mark favorites, and a filter shows only them, across a reload", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  const tiles = page
    .getByTestId("game-list")
    .locator('[data-testid^="game-tile:"]');
  const shown = page.getByTestId("games-shown");
  const chip = page.getByTestId("filter-favorites");
  await expect(tiles.first()).toBeVisible();
  const total = await tiles.count();
  await expect(chip).toHaveCount(0);

  const star = page.getByTestId("favorite:briscola");
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  // Starring never opens the game's sheet, or moves the game.
  await expect(page.getByTestId("game-sheet")).toHaveCount(0);
  await expect(tiles).toHaveCount(total);
  await page.getByTestId("favorite:bridge").click();
  await expect(chip).toContainText("2");

  await page.reload();
  await expect(chip).toContainText("2");
  await chip.click();
  await expect(tiles).toHaveCount(2);
  await expect(shown).toContainText(`Showing 2 of ${total} games`);

  // Taking the last star away turns the filter off.
  await page.getByTestId("favorite:bridge").click();
  await page.getByTestId("favorite:briscola").click();
  await expect(chip).toHaveCount(0);
  await expect(tiles).toHaveCount(total);
});

test("filters narrow the games and say how many are left out", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  const list = page.getByTestId("game-list");
  const tiles = list.locator('[data-testid^="game-tile:"]');
  const shown = page.getByTestId("games-shown");
  await expect(tiles.first()).toBeVisible();
  const total = await tiles.count();
  await expect(shown).toHaveText(`${total} games`);
  await expect(page.getByTestId("filter-clear")).toHaveCount(0);

  await page.getByTestId("filter-players:4").click();
  await expect(page.getByTestId("filter-players:4")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(shown).toContainText("Showing");
  const fours = await tiles.count();
  expect(fours).toBeGreaterThan(0);
  expect(fours).toBeLessThan(total);
  await expect(shown).toContainText(`Showing ${fours} of ${total} games`);
  for (const text of await tiles.allInnerTexts()) {
    expect(text).toContain("4 players");
  }

  await page.getByTestId("filter-type:Trick-taking").click();
  for (const text of await tiles.allInnerTexts()) {
    expect(text).toContain("4 players · Trick-taking");
  }
  await expect(page.getByTestId("game-tile:bridge")).toBeVisible();

  // Tapping a chip that is on takes it off again.
  await page.getByTestId("filter-players:4").click();
  await expect(page.getByTestId("game-tile:briscola")).toBeVisible();

  await page.getByTestId("filter-clear").click();
  await expect(tiles).toHaveCount(total);
  await expect(shown).toHaveText(`${total} games`);
});

test("games on this device: Your games skips finished ones, the sheet lists all", async ({
  page,
}) => {
  const consoleMessages = trackConsoleMessages(page);
  await seedLocalStorage(page, {
    "recent-games": [
      kept("local-done", 1, { turn: "them", finished: true }),
      kept("local-theirs", 5, { turn: "them", finished: false }),
      kept("local-mine", 60, { turn: "you", finished: false }),
      kept("online-1", 2),
    ],
  });
  await page.goto("/?offline=1");

  const cards = page
    .getByTestId("home-continue")
    .locator('[data-testid^="continue:"]');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toHaveAttribute(
    "data-testid",
    "continue:local-theirs"
  );
  await expect(page.getByTestId("continue-state:local-theirs")).toHaveText(
    "Their turn"
  );
  await expect(page.getByTestId("continue:local-theirs")).toContainText(
    "5 minutes ago"
  );
  await expect(page.getByTestId("your-games:device")).toContainText(
    "On this device"
  );
  await expect(page.getByTestId("your-games:online")).toHaveCount(0);
  await expect(page.getByTestId("continue-state:local-mine")).toHaveText(
    "Your turn"
  );
  await expect(page.getByTestId("all-my-games")).toHaveAccessibleName(
    "All your games (4)"
  );

  const rows = await listedStates(page);
  expect(rows.map((row) => row.replace(/\s+/g, " "))).toEqual([
    "Briscola 1 minute ago Finished",
    "Briscola 5 minutes ago Their turn",
    "Briscola 1 hour ago Your turn",
    "Briscola 2 minutes ago Not available now",
  ]);
  await expect(page.getByTestId("my-game:online-1")).toBeDisabled();

  // Escape closes the sheet back to Home.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("my-games-sheet")).toHaveCount(0);
  await expect(page.getByTestId("home-continue")).toBeVisible();
  assertNoConsoleErrors(consoleMessages);
});

test("online games take whose turn it is and who is missing from the server", async ({
  page,
  browser,
}) => {
  const consoleMessages = trackConsoleMessages(page);
  await page.goto("/");
  await joinFamily(page);

  // A Briscola table of two people: whoever holds P1 has the first turn.
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  const theirs = await openFamilyTable(otherPage, { seed: DEFAULT_SEED });
  await page.goto(`/briscola/${theirs}`);
  await expect(page.getByTestId("game-table")).toBeVisible();
  await exitGameViaMenu(page);
  await exitGameViaMenu(otherPage);

  // A Bridge table that waits for three more.
  await openGame(page, "bridge");
  await page.getByTestId("play").click();
  await expect(page.getByTestId("fill-with-bots")).toBeVisible();
  const waiting = gameIdOf(page);
  await exitGameViaMenu(page);

  // A game this device remembers that the server does not have.
  await page.evaluate(() => {
    const games = JSON.parse(localStorage.getItem("recent-games") ?? "[]");
    games.push({
      gameId: "gone",
      rulesId: "briscola",
      lastPlayerId: "P1",
      lastJoinedAt: Date.now() - 60_000,
    });
    localStorage.setItem("recent-games", JSON.stringify(games));
  });
  await page.reload();

  await expect(page.getByTestId(`continue-state:${waiting}`)).toHaveText(
    "Waiting for 3 players"
  );
  await expect(
    page.getByTestId("your-games:online").getByTestId(`continue:${waiting}`)
  ).toBeVisible();
  const mine = await page.getByTestId(`continue-state:${theirs}`).innerText();
  const theirTurn = await otherPage
    .getByTestId(`continue-state:${theirs}`)
    .innerText();
  expect([mine, theirTurn].sort()).toEqual(["Their turn", "Your turn"]);

  await page.getByTestId("all-my-games").click();
  const sheet = page.getByRole("dialog", { name: "Your games" });
  await expect(sheet.getByTestId("my-game:gone")).toContainText(
    "Not available now"
  );
  await expect(sheet.getByTestId(`my-game:${waiting}`)).toContainText(
    "Waiting"
  );
  // Only the game out of play can leave the list; the others are shared.
  await expect(sheet.locator('[data-testid^="remove-game:"]')).toHaveCount(1);
  await sheet.getByTestId("remove-game:gone").click();
  await expect(sheet.getByTestId("remove-confirm")).toContainText(
    "Other players keep theirs."
  );
  await sheet.getByTestId("remove-confirm-yes").click();
  await expect(sheet.getByTestId("my-game:gone")).toHaveCount(0);
  await expect(sheet.locator('[data-testid^="my-game:"]')).toHaveCount(2);
  // A family member is signed in, so nothing offers it.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("family-sign-in")).toHaveCount(0);
  await expect(page.getByTestId("header-sign-in")).toHaveCount(0);
  await other.close();
  assertNoConsoleErrors(consoleMessages);
});

test("a game on this device is deleted with its save, and finished ones clear together", async ({
  page,
}) => {
  const consoleMessages = trackConsoleMessages(page);
  await seedLocalStorage(page, {
    "recent-games": [
      kept("local-done1", 3, { turn: "them", finished: true }),
      kept("local-done2", 4, { turn: "you", finished: true }),
    ],
  });
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  await page.getByTestId("play").click();
  await expect(page).toHaveURL(/\/briscola\/local-/, { timeout: 20000 });
  const gameId = new URL(page.url()).pathname.split("/")[2]!;
  await exitGameViaMenu(page);

  const saved = () =>
    page.evaluate(
      (id) =>
        new Promise<boolean>((resolve, reject) => {
          const open = indexedDB.open("anycard", 1);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const get = open.result
              .transaction("games")
              .objectStore("games")
              .count(id);
            get.onsuccess = () => {
              open.result.close();
              resolve(get.result > 0);
            };
          };
        }),
      gameId
    );
  await expect.poll(saved).toBe(true);

  await page.getByTestId("all-my-games").click();
  const sheet = page.getByTestId("my-games-sheet");
  await sheet.getByTestId(`remove-game:${gameId}`).click();
  await expect(sheet.getByTestId("remove-confirm")).toContainText(
    "This can't be undone."
  );
  // Cancel keeps it.
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet.getByTestId(`my-game:${gameId}`)).toBeVisible();
  await sheet.getByTestId(`remove-game:${gameId}`).click();
  await sheet.getByTestId("remove-confirm-yes").click();
  await expect(sheet.getByTestId(`my-game:${gameId}`)).toHaveCount(0);
  await expect.poll(saved).toBe(false);

  await sheet.getByTestId("clear-finished:device").click();
  await expect(sheet.getByTestId("remove-confirm")).toContainText(
    "Delete 2 games from the device?"
  );
  await sheet.getByTestId("remove-confirm-yes").click();
  // Nothing is left, so the sheet closes and Home has no games to list.
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("home-continue")).toHaveCount(0);
  assertNoConsoleErrors(consoleMessages);
});

test("a game's sheet has one Play, saying the family can join, and its rules return to it", async ({
  page,
}) => {
  const consoleMessages = trackConsoleMessages(page);
  await page.goto("/");
  await joinFamily(page);
  await page.getByTestId("game-tile:bridge").click();
  const sheet = page.getByRole("dialog", { name: "Bridge" });
  await expect(sheet).toContainText("4 players · in partners");
  await expect(sheet.getByTestId("play")).toHaveText("Play");
  await expect(sheet).toContainText("Your family can join");
  await expect(sheet.getByRole("radiogroup")).toHaveCount(0);

  await sheet.getByTestId("how-to-play").click();
  await expect(
    page
      .getByRole("dialog", { name: "Bridge" })
      .and(page.getByTestId("rules-sheet"))
      .filter({ has: page.getByText("How to play", { exact: true }) })
  ).toBeVisible();
  await expect(
    page
      .getByTestId("rules-sheet")
      .getByRole("heading", { name: "Overview", level: 3 })
  ).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("rules-sheet")).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId("how-to-play")).toBeFocused();

  await page.goBack();
  await expect(page.getByTestId("game-sheet")).toHaveCount(0);
  await expect(page.getByTestId("game-tile:bridge")).toBeFocused();
  assertNoConsoleErrors(consoleMessages);
});

test("offline, a game's sheet plays against bots, with no word of the family", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  const sheet = page.getByRole("dialog", { name: "Briscola" });
  await expect(sheet.getByTestId("play")).toBeVisible();
  await expect(sheet).not.toContainText("family");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("game-sheet")).toHaveCount(0);
});

test("Play and the rules are in reach when a game opens on a short phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 914, height: 363 });
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:bridge").click();
  await expect(page.getByTestId("play")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("how-to-play")).toBeInViewport({ ratio: 1 });
});

test("the oldest saved game stays reachable in a short sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 914, height: 363 });
  await seedLocalStorage(page, {
    "recent-games": Array.from({ length: 8 }, (_, i) =>
      kept(`local-${i}`, i + 1, { turn: "you", finished: false })
    ),
  });
  await page.goto("/?offline=1");
  await page.getByTestId("all-my-games").click();
  const last = page.getByTestId("my-game:local-7");
  await page
    .getByTestId("my-games-sheet")
    .locator(".menu-sheet-body")
    .evaluate((body) => {
      body.scrollTop = body.scrollHeight;
    });
  await expect(last).toBeInViewport({ ratio: 1 });
});

test("move choices have equal space and respond to arrow keys", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?offline=1");
  await page.getByTestId("account-button").click();
  const group = page.getByRole("radiogroup", { name: "Move cards by" });
  const choices = group.locator("label");
  await choices.first().click();
  await page.keyboard.press("ArrowRight");
  await expect(group.getByRole("radio", { name: "Dragging" })).toBeChecked();
  const [a, b] = await choices.evaluateAll((labels) =>
    labels.map((label) => label.clientWidth)
  );
  expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
});
