import { test, expect, type Page } from "@playwright/test";
import {
  chooseCard,
  assertNoConsoleErrors,
  openGameMenu,
  trackConsoleMessages,
  waitForSettledTable,
  playWithBots,
} from "./helpers";
import { openSavedGame, playedGame } from "./savedTable";

// Tests: frontend/src/components/GameMenu.tsx

test.use({ reducedMotion: "reduce" });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 1440, height: 900 },
]) {
  test(`the table menu opens rules, scores, log and hand sorting at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    const errors = trackConsoleMessages(page);
    await page.goto("/?offline=1");
    await page.getByTestId("game-tile:gin-rummy").click();
    await page.getByText("A particular deal").click();
    await page.getByLabel(/same seed deals the same cards/i).fill("TABLE-MENU");
    await playWithBots(page);
    // The deal animates card by card, slower on a busy machine.
    await expect(
      page.getByTestId("pile:P1-hand").locator('[data-testid^="card:"]')
    ).toHaveCount(10, { timeout: 30000 });
    await waitForSettledTable(page);

    await expect(page.locator(".game-header button")).toHaveCount(1);
    await expect(page.getByRole("combobox")).toHaveCount(0);
    const header = await page.locator(".game-header").boundingBox();
    expect(header?.width).toBeLessThan(60);
    expect(header?.height).toBeLessThan(60);
    await page.screenshot({ path: testInfo.outputPath("table.png") });

    await openGameMenu(page);
    const menu = page.getByTestId("game-menu");
    await expect(menu.getByTestId("menu-value:Seed")).toBeHidden();
    await expect(menu.getByTestId("menu-value:Game ID")).toBeHidden();
    await expect(menu.getByRole("switch", { name: "Free Move" })).toBeHidden();
    await expect(menu.getByTestId("menu-settings")).toBeVisible();
    const sort = menu.getByRole("radiogroup", {
      name: "Sort hand",
      exact: true,
    });
    // Sorting sits with the other advanced options.
    await expect(sort).toBeHidden();
    await menu.getByText("Advanced options", { exact: true }).click();
    await expect(sort).toBeVisible();
    const options = sort.getByRole("radio");
    const choice = options.nth(1);
    const value = await choice.inputValue();
    await sort.locator("label").nth(1).click();
    await page.screenshot({ path: testInfo.outputPath("menu.png") });
    await menu.getByRole("button", { name: "Close" }).click();
    await openGameMenu(page);
    await menu.getByText("Advanced options", { exact: true }).click();
    await expect(sort.getByRole("radio", { checked: true })).toHaveValue(value);

    for (const action of ["Play this hand again", "Deal a new hand"]) {
      await menu.getByRole("button", { name: action }).click();
      const confirmation = page.getByRole("dialog").last();
      await expect(
        confirmation.getByRole("button", { name: "Cancel" })
      ).toBeVisible();
      await confirmation.getByRole("button", { name: "Cancel" }).click();
      await expect(menu).toBeVisible();
    }

    // Rules open over the menu, and closing them returns to it.
    await menu.getByRole("button", { name: "Rules", exact: true }).click();
    const rules = page.getByTestId("rules-sheet");
    await expect(rules).toBeVisible();
    await rules.getByRole("button", { name: "Close" }).click();
    await expect(rules).toHaveCount(0);
    await expect(menu).toBeVisible();

    const scoresButton = menu.getByRole("button", {
      name: "Scores",
      exact: true,
    });
    await scoresButton.click();
    await expect(menu).toBeVisible();
    const scores = page.getByTestId("scores-sheet");
    await expect(scores).toBeVisible();

    await scores.getByRole("button", { name: "Close" }).click();
    await expect(scores).toHaveCount(0);
    await expect(scoresButton).toBeFocused();
    await expect(sort).toBeVisible();

    await scoresButton.click();
    await expect(scores).toBeVisible();
    await page.goBack();
    await expect(scores).toHaveCount(0);
    await expect(scoresButton).toBeFocused();

    await menu.getByRole("button", { name: "Game log", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Game log", exact: true })
    ).toBeVisible();
    await page
      .getByRole("dialog", { name: "Game log", exact: true })
      .getByRole("button", { name: "Close", exact: true })
      .click();
    // The log, too, opened over the menu and returns to it.
    await expect(menu).toBeVisible();

    await expect(menu.getByTestId("menu-value:Seed")).toContainText(
      "TABLE-MENU"
    );
    await expect(menu.getByTestId("menu-value:Game ID")).toBeVisible();
    await expect(menu.getByRole("switch", { name: "Free Move" })).toHaveCount(
      0
    );
    const advanced = menu.locator("summary", {
      hasText: "Advanced options",
    });
    const isOpen = () =>
      advanced.evaluate((el) => (el.parentElement as HTMLDetailsElement).open);
    await advanced.focus();
    await page.keyboard.press("Enter");
    await expect.poll(isOpen).toBe(false);
    await page.keyboard.press("Space");
    await expect.poll(isOpen).toBe(true);
    await expect(menu).toBeVisible();

    // Continue game is the plain way back to the table.
    await menu.getByRole("button", { name: "Continue game" }).click();
    await expect(menu).toHaveCount(0);
    assertNoConsoleErrors(errors);
  });
}

test("a seat with two sortable hands gets one titled sort control per hand", async ({
  page,
}) => {
  const errors = trackConsoleMessages(page);
  // No registered game deals a seat two sortable hands, so the page is handed
  // a Gin Rummy definition whose layouts make P1's first meld a second one.
  // The offline worker bundles every layout, so it is changed on its way out.
  await page.addInitScript(() => {
    type Styles = Record<string, Record<string, unknown>>;
    const listen = Worker.prototype.addEventListener;
    Worker.prototype.addEventListener = function (
      this: Worker,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions
    ) {
      if (type !== "message" || typeof listener !== "function") {
        return listen.call(this, type, listener, options);
      }
      const edited = (event: Event) => {
        const payload = (event as MessageEvent).data?.payload;
        if (payload?.ok && payload.rulesId === "gin-rummy") {
          for (const layout of Object.values(payload.layouts)) {
            const styles = (layout as { pileStyles: Styles }).pileStyles;
            styles["P1-meld-1"] = {
              ...styles["P1-meld-1"],
              isHand: true,
              sort: styles["P1-hand"].sort,
            };
          }
        }
        listener.call(this, event);
      };
      return listen.call(this, type, edited, options);
    };
  });
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:gin-rummy").click();
  await playWithBots(page);
  await waitForSettledTable(page);
  await expect(
    page.getByTestId("pile:P1-hand").locator('[data-testid^="card:"]')
  ).toHaveCount(10);

  await openGameMenu(page);
  const menu = page.getByTestId("game-menu");
  await menu.getByText("Advanced options", { exact: true }).click();
  const sorts = menu.getByRole("radiogroup", { name: /^Sort hand: / });
  await expect(sorts).toHaveCount(2);
  await expect(
    menu.getByRole("radiogroup", { name: "Sort hand", exact: true })
  ).toHaveCount(0);
  const [hand, meld] = [sorts.nth(0), sorts.nth(1)];
  await expect(meld).toHaveAccessibleName("Sort hand: Meld 1");
  for (const sort of [hand, meld]) {
    await expect(sort.getByRole("radio")).toHaveCount(3);
  }

  // Each hand remembers its own choice.
  await hand.locator("label").nth(2).click();
  await meld.locator("label").nth(0).click();
  await menu.getByRole("button", { name: "Close" }).click();
  await openGameMenu(page);
  await menu.getByText("Advanced options", { exact: true }).click();
  await expect(hand.getByRole("radio", { checked: true })).toHaveValue(
    "suit-then-rank"
  );
  await expect(meld.getByRole("radio", { checked: true })).toHaveValue(
    "unsorted"
  );
  assertNoConsoleErrors(errors);
});

/** Every pile on the table and the cards in it, in order. */
async function tableCards(page: Page) {
  return page
    .locator('[data-testid^="pile:"]')
    .evaluateAll((piles) =>
      piles.map((pile) => [
        pile.getAttribute("data-testid"),
        [...pile.querySelectorAll('[data-testid^="card:"]')].map((card) =>
          card.getAttribute("data-testid")
        ),
      ])
    );
}

test("cancelling either deal action leaves the game as it was", async ({
  page,
}) => {
  const errors = trackConsoleMessages(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("move-type", JSON.stringify("click"));
  });
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  await page.getByText("A particular deal").click();
  await page.getByLabel(/same seed deals the same cards/i).fill("MENU-CANCEL");
  await playWithBots(page);

  // Play one card so the game is no longer at the start of the hand.
  const hand = page.getByTestId("pile:P1-hand");
  const playable = hand.locator('[data-testid^="card:"].cursor-pointer');
  await expect(playable.first()).toBeVisible({ timeout: 30000 });
  await waitForSettledTable(page);
  const card = hand.getByTestId(
    (await playable.first().getAttribute("data-testid"))!
  );
  await chooseCard(card);
  await page.getByTestId("pile:trick").click();
  await expect(card).toHaveCount(0);
  await expect(playable).toHaveCount(3, { timeout: 30000 });
  await waitForSettledTable(page);
  const before = await tableCards(page);

  await openGameMenu(page);
  const menu = page.getByTestId("game-menu");
  for (const [action, title] of [
    ["Play this hand again", "Play this hand again?"],
    ["Deal a new hand", "Deal a new hand?"],
  ]) {
    await menu.getByRole("button", { name: action }).click();
    const confirmation = page.getByRole("dialog", { name: title });
    await confirmation.getByRole("button", { name: "Cancel" }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(menu).toBeVisible();
  }
  await menu.getByRole("button", { name: "Close" }).click();
  await waitForSettledTable(page);
  expect(await tableCards(page)).toEqual(before);

  // The comparison notices a changed game: confirming restarts the hand.
  await openGameMenu(page);
  await menu.getByRole("button", { name: "Play this hand again" }).click();
  await page
    .getByRole("dialog", { name: "Play this hand again?" })
    .getByRole("button", { name: "Play it again" })
    .click();
  await expect(card).toBeVisible({ timeout: 30000 });
  await waitForSettledTable(page);
  expect(await tableCards(page)).not.toEqual(before);
  assertNoConsoleErrors(errors);
});

test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("no cards fly over the menu opened during the deal", async ({
    page,
  }) => {
    await page.goto("/?offline=1");
    await page.getByTestId("game-tile:gin-rummy").click();
    await playWithBots(page);
    // Cards travel in view transitions, drawn above every part of the page.
    await page.waitForFunction(() =>
      document
        .getAnimations()
        .some((a) =>
          (a.effect as KeyframeEffect | null)?.pseudoElement?.includes(
            "view-transition"
          )
        )
    );
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await expect(page.getByTestId("game-menu")).toBeVisible();
    const flying = await page.evaluate(async () => {
      let seen = 0;
      const end = performance.now() + 2500;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        if (
          document
            .getAnimations()
            .some((a) =>
              /view-transition-group\(card-/.test(
                (a.effect as KeyframeEffect | null)?.pseudoElement ?? ""
              )
            )
        ) {
          seen += 1;
        }
      }
      return seen;
    });
    expect(flying, "frames with a card flying over the open menu").toBe(0);
  });
});

test("Back to Home reads as leaving the game, in red", async ({ page }) => {
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  await playWithBots(page);
  await openGameMenu(page);
  const home = page
    .getByTestId("game-menu")
    .getByRole("button", { name: /Back to Home/ });
  const [r, g, b] = await home.evaluate((el) =>
    getComputedStyle(el).color.match(/\d+/g)!.slice(0, 3).map(Number)
  );
  expect(r - Math.max(g, b), "red text").toBeGreaterThan(80);
});

test("Scores fills an upright phone's width, titled once by the game's sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSavedGame(page, await playedGame("bridge", 60));
  await openGameMenu(page);
  await page
    .getByTestId("game-menu")
    .getByText("Scores", { exact: true })
    .click();
  const sheet = page.getByTestId("scores-sheet");
  const card = sheet.locator(".menu-sheet");
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  expect(box.width, "the card spans the screen").toBeGreaterThanOrEqual(389);
  await expect(sheet.getByRole("heading")).toHaveText(
    "Rubber Bridge – Score Sheet"
  );
  await expect(sheet.getByText("Rubber Bridge – Score Sheet")).toHaveCount(1);
  const heading = (await sheet.getByRole("heading").boundingBox())!;
  expect(heading.height, "a one-line heading").toBeLessThan(30);
  // Read like the rules: body text at their size, headings in bold.
  const style = (text: string) =>
    sheet
      .getByText(text, { exact: true })
      .first()
      .evaluate((el) => {
        const cell = el.closest("div")!;
        const { fontSize, fontWeight } = getComputedStyle(cell);
        return { size: parseFloat(fontSize), weight: Number(fontWeight) };
      });
  const head = await style("Category");
  expect(head.weight, "headings are bold").toBeGreaterThanOrEqual(700);
  expect((await style("Games Won")).size, "body text").toBeGreaterThanOrEqual(
    13
  );
  await page.setViewportSize({ width: 914, height: 363 });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("game-menu")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Scores", exact: true })
  ).toBeFocused();
});

test("a tapped card lights only the piles it may go to, whatever was stored", async ({
  page,
}) => {
  // A stored choice to let cards go anywhere is not read.
  await page.addInitScript(() =>
    localStorage.setItem("free-drag-enabled", "true")
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await openSavedGame(page, await playedGame("briscola", 1));
  await waitForSettledTable(page);
  const card = page
    .getByTestId("pile:P1-hand")
    .locator('[data-testid^="card:"]')
    .first();
  await card.dispatchEvent("click");
  await expect(
    page.locator('[data-testid="pile:trick"][data-droptarget="true"]')
  ).toHaveCount(1);
  await expect(page.locator('[data-droptarget="true"]')).toHaveCount(1);
  // The one ring is the trick's.
  await expect(page.locator(".move-target-ring")).toHaveCount(1);
});

test("a pile you may take from has the same ring as one you may play to", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  // Canasta, your turn to draw: only the stock may be taken from.
  await openSavedGame(page, await playedGame("canasta", 29), "game-table");
  await waitForSettledTable(page);
  await expect(
    page.getByTestId("pile:deck").locator(".move-target-ring")
  ).toHaveCount(1);
  await expect(page.locator(".move-target-ring")).toHaveCount(1);
});

test("Back to Home goes straight Home, and the game is kept", async ({
  page,
}) => {
  await page.goto("/?offline=1");
  await page.getByTestId("game-tile:briscola").click();
  await playWithBots(page);
  await openGameMenu(page);
  await page
    .getByTestId("game-menu")
    .getByRole("button", { name: /Back to Home/ })
    .click();
  await expect(page.getByTestId("home")).toBeVisible();
  await expect(page.getByTestId("all-my-games")).toBeVisible();
});

test("Advanced options can hide where a card may go; it still goes there", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSavedGame(page, await playedGame("briscola", 1));
  await openGameMenu(page);
  const menu = page.getByTestId("game-menu");
  await menu.getByText("Advanced options", { exact: true }).click();
  const highlight = menu.getByRole("switch", { name: "Highlight targets" });
  await expect(highlight).toHaveAttribute("aria-checked", "true");
  await highlight.click();
  await menu.getByRole("button", { name: "Close" }).click();

  const card = page
    .getByTestId("pile:P1-hand")
    .locator('[data-testid^="card:"]')
    .first();
  const cardTestId = await card.getAttribute("data-testid");
  await card.dispatchEvent("click");
  const trick = page.locator(
    '[data-testid="pile:trick"][data-droptarget="true"]'
  );
  await expect(trick).toHaveCount(1);
  await expect(page.locator(".move-target-ring")).toHaveCount(0);
  await page.getByTestId("pile:trick").dispatchEvent("click");
  // The bot answers at once and the trick may be taken before a count of one
  // is seen; the played card leaving the hand is what shows it went.
  await expect(
    page.getByTestId("pile:P1-hand").locator(`[data-testid="${cardTestId}"]`)
  ).toHaveCount(0);
});

test("Settings from Home has the same advanced options as a table's menu", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?offline=1");
  await page.getByTestId("account-button").click();
  const settings = page.getByTestId("settings-sheet");
  await settings.getByText("Advanced options", { exact: true }).click();
  const skip = settings.getByRole("switch", { name: "Skip dealing" });
  await expect(
    settings.getByRole("switch", { name: "Highlight targets" })
  ).toHaveAttribute("aria-checked", "true");
  await expect(skip).toHaveAttribute("aria-checked", "false");
  await skip.click();

  // The same setting, seen from a table.
  await openSavedGame(page, await playedGame("briscola", 1));
  await openGameMenu(page);
  const menu = page.getByTestId("game-menu");
  await menu.getByText("Advanced options", { exact: true }).click();
  await expect(
    menu.getByRole("switch", { name: "Skip dealing" })
  ).toHaveAttribute("aria-checked", "true");
});
