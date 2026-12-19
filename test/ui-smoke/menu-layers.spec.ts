import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  assertNoConsoleErrors,
  exitGameViaMenu,
  openGameMenu,
  trackConsoleMessages,
  waitForSettledTable,
  playWithBots,
} from "./helpers";

// Tests: frontend/src/components/Home/useMenuRoute.ts

test.use({ reducedMotion: "reduce" });

const settings = (page: Page) =>
  page.getByRole("dialog", { name: "Settings", exact: true });
const gameMenu = (page: Page) => page.getByTestId("game-menu");

async function expectFocused(locator: Locator) {
  await expect(locator).toBeFocused();
}

/** Picks a choice by its label, as a player taps it. */
async function choose(group: Locator, name: string) {
  await group.locator("label", { hasText: name }).click();
  await expect(group.getByRole("radio", { name })).toBeChecked();
}

test("Settings and About over Home go back to Home, focus on their openers", async ({
  page,
}) => {
  const errors = trackConsoleMessages(page);
  await page.goto("/?offline=1");
  // One small line: copyright, licence and version.
  await expect(page.getByTestId("home-copyright")).toHaveText(
    /^© \d{4} JPH · AGPLv3 · \w+$/
  );
  const about = page.getByTestId("home-about");
  await about.click();
  const dialog = page.getByRole("dialog", { name: "About AnyCard" });
  await expect(dialog).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#about");
  // What Home's footer showed now ends About, with nothing folded away.
  await expect(dialog.getByText("AnyCard Engine")).toBeVisible();
  await expect(dialog.getByTestId("about-version")).toBeVisible();
  // Offline there is no server to name.
  await expect(dialog.getByTestId("about-server-version")).toHaveCount(0);
  await expect(dialog.getByText("Advanced options")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("dialog", { name: "About AnyCard" })).toHaveCount(
    0
  );
  await expectFocused(about);

  const logo = page.getByTestId("home-logo");
  await logo.click();
  await expect(
    page.getByRole("dialog", { name: "About AnyCard" })
  ).toBeVisible();
  await page.goBack();
  await expectFocused(logo);

  const avatar = page.getByTestId("account-button");
  await avatar.click();
  await expect(settings(page)).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#settings");

  await page.goBack();
  await expect(settings(page)).toHaveCount(0);
  await expect(page.getByTestId("home")).toBeVisible();
  await expectFocused(avatar);

  // The close button, Escape and the scrim close the top layer the same way.
  await avatar.click();
  await settings(page).getByTestId("sheet-close").click();
  await expect(settings(page)).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe("");
  await expectFocused(avatar);
  await avatar.click();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await avatar.click();
  await page.mouse.click(5, 5);
  await expect(settings(page)).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe("");
  assertNoConsoleErrors(errors);
});

test("Settings offers the same choices from Home and from a table", async ({
  page,
}) => {
  const contents = () =>
    settings(page)
      .locator("h2, h3, [role=radiogroup], [role=switch], .menu-row")
      .evaluateAll((els) =>
        els.map(
          (el) => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? ""
        )
      );
  await page.goto("/?offline=1");
  await page.getByTestId("account-button").click();
  await expect(settings(page)).toBeVisible();
  const fromHome = await contents();
  await page.keyboard.press("Escape");

  await page.getByTestId("game-tile:briscola").click();
  await playWithBots(page);
  await openGameMenu(page);
  await gameMenu(page).getByText("Settings", { exact: true }).click();
  await expect(settings(page)).toBeVisible();
  expect(await contents()).toEqual(fromHome);
});

test("cards move by tapping unless a player chooses dragging", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?offline=1");
  await page.getByTestId("account-button").click();
  await expect(
    settings(page).getByRole("radio", { name: "Tapping" })
  ).toBeChecked();
});

test("Settings choices are radio groups and switches, and take effect", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  await page.getByTestId("account-button").click();
  const sheet = settings(page);
  await expect(
    sheet.getByRole("radiogroup", { name: "Appearance" })
  ).toHaveCount(0);

  const cards = sheet.getByRole("radiogroup", { name: "Cards" });
  await choose(cards, "Napoletane");
  await choose(
    sheet.getByRole("radiogroup", { name: "Move cards by" }),
    "Dragging"
  );
  // Only the Android app can hold the screen one way.
  await expect(sheet.getByRole("radiogroup", { name: "Screen" })).toHaveCount(
    0
  );
  const sounds = sheet.getByRole("switch", { name: "Sounds" });
  const before = await sounds.getAttribute("aria-checked");
  await sounds.click();
  await expect(sounds).not.toHaveAttribute("aria-checked", before ?? "");

  // The choices outlive the sheet.
  await page.keyboard.press("Escape");
  await page.getByTestId("account-button").click();
  await expect(
    settings(page).getByRole("radio", { name: "Napoletane" })
  ).toBeChecked();
  await expect(
    settings(page).getByRole("radio", { name: "Dragging" })
  ).toBeChecked();
});

test("How to play over a game's sheet goes back to the sheet, then Home", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  const tile = page.getByTestId("game-tile:briscola");
  await tile.click();
  const sheet = page.getByTestId("game-sheet");
  await expect(sheet).toBeVisible();
  const howToPlay = page.getByTestId("how-to-play");
  await howToPlay.click();
  await expect(page.getByTestId("rules-sheet")).toBeVisible();

  await page.goBack();
  await expect(page.getByTestId("rules-sheet")).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expectFocused(howToPlay);

  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expectFocused(tile);
});

test("sign-in over a game's sheet goes back to the sheet", async ({ page }) => {
  // Sign-in is off in tests, so the layer is entered by its address; the
  // sheet's "Play with family" opens the same address when sign-in is on.
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  await expect(page.getByTestId("game-sheet")).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#games/briscola/sign-in";
  });
  await expect(page.getByTestId("sign-in-sheet")).toBeVisible();

  await page.goBack();
  await expect(page.getByTestId("sign-in-sheet")).toHaveCount(0);
  await expect(page.getByTestId("game-sheet")).toBeVisible();
});

test("About opened on Home after leaving a table closes back to Home", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:bridge").click();
  await playWithBots(page);
  await exitGameViaMenu(page);

  await page.getByTestId("home-about").click();
  const about = page.getByRole("dialog", { name: "About AnyCard" });
  await expect(about).toBeVisible();
  await page.getByTestId("sheet-close").click();

  await expect(about).toHaveCount(0);
  await expect(page.getByTestId("home")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/");
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 1440, height: 900 },
]) {
  test(`Settings over the in-game menu goes back to the menu, then the table, then Home at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const errors = trackConsoleMessages(page);
    await page.goto("/?offline=1");
    await page.getByTestId("game-tile:briscola").click();
    await playWithBots(page);
    await waitForSettledTable(page);
    const tablePath = new URL(page.url()).pathname;

    await openGameMenu(page);
    expect(new URL(page.url()).hash).toBe("#menu");
    const openSettings = gameMenu(page).getByTestId("menu-settings");
    await openSettings.click();
    await expect(settings(page)).toBeVisible();
    expect(new URL(page.url()).hash).toBe("#menu/settings");

    // Escape closes Settings only; the menu stays under it.
    await page.keyboard.press("Escape");
    await expect(settings(page)).toHaveCount(0);
    await expect(gameMenu(page)).toBeVisible();
    await expectFocused(openSettings);

    await openSettings.click();
    await expect(settings(page)).toBeVisible();
    await page.goBack();
    await expect(settings(page)).toHaveCount(0);
    await expect(gameMenu(page)).toBeVisible();
    await expectFocused(openSettings);

    await page.goBack();
    await expect(gameMenu(page)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(tablePath);
    await waitForSettledTable(page);
    await expect(page.getByTestId("meta:player-id")).toHaveText("P1");

    // With nothing open, Back goes Home and the game is kept.
    await page.goBack();
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(page.getByTestId("home-continue")).toBeVisible();
    assertNoConsoleErrors(errors);
  });
}
