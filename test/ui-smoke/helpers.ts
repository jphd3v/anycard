import { expect, BrowserContext, Locator, Page } from "@playwright/test";

export const DEFAULT_RULES_ID = "briscola";
export const DEFAULT_SEED = "ui-smoke-12345";

export type ConsoleRecord = {
  type: string;
  message: string;
};

export function trackConsoleMessages(page: Page): ConsoleRecord[] {
  const records: ConsoleRecord[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      records.push({
        type: msg.type(),
        message: msg.text(),
      });
    }
  });

  page.on("pageerror", (error) => {
    records.push({
      type: "error",
      message: error.message,
    });
  });

  return records;
}

export function assertNoConsoleErrors(
  records: ConsoleRecord[],
  ignorePatterns: RegExp[] = []
): void {
  // Default patterns to ignore (browser-specific quirks that don't indicate problems)
  const defaultIgnorePatterns = [
    /XML Parsing Error/i, // Firefox-specific: logs when parsing non-XML responses
    /due to access control checks/i, // WebKit-specific: CORS preflight logging
    /WebKit encountered an internal error/i, // WebKit-specific: internal errors during network simulation
    /Transition was skipped/i, // Chromium: logs when a View Transition is interrupted by a newer one
    /ERR_INTERNET_DISCONNECTED/i, // Expected noise from context.setOffline() in tests that simulate disconnects
  ];

  const allIgnorePatterns = [...defaultIgnorePatterns, ...ignorePatterns];

  const errors = records.filter((record) => {
    if (record.type !== "error") return false;
    // Check if error matches any ignore pattern
    return !allIgnorePatterns.some((pattern) => pattern.test(record.message));
  });
  if (errors.length === 0) return;

  const details = errors.map((error) => `- ${error.message}`).join("\n");
  throw new Error(`Console errors detected:\n${details}`);
}

/** The family code of the test backend (scripts/convex-local-env.mjs). */
const FAMILY_CODE = "local-family";

/**
 * From Home: joins the family under a fresh name, so Play opens family
 * tables. Each browser context is its own signed-in guest.
 */
export async function joinFamily(page: Page): Promise<void> {
  const enter = page.getByRole("button", { name: "Enter the family code" });
  await expect(enter).toBeVisible({ timeout: 30000 });
  await enter.click();
  await page.locator("#family-code").fill(FAMILY_CODE);
  await page
    .locator("#family-name")
    .fill(`Tester ${Math.random().toString(36).slice(2, 8)}`);
  await page.getByRole("button", { name: "Join the family" }).click();
  await expect(page.locator("#family-code")).toHaveCount(0);
}

export async function goToLobby(page: Page): Promise<void> {
  await page.goto("/");
  await joinFamily(page);
  await expect(page.getByRole("heading", { name: /AnyCard/i })).toBeVisible();
  await expect(page.getByTestId("game-list")).toBeVisible({
    timeout: 30000,
  });
}

/** From the home screen: a game's tile opens its page. */
export async function openGame(page: Page, rulesId: string): Promise<void> {
  await page.getByTestId(`game-tile:${rulesId}`).click();
  await expect(page.getByTestId("play")).toBeVisible({ timeout: 15000 });
}

/** The game id in the address bar, at a table. */
export function gameIdOf(page: Page): string {
  const gameId = new URL(page.url()).pathname.split("/")[2];
  if (!gameId) throw new Error(`No game id in ${page.url()}`);
  return gameId;
}

/** Before the deal, moves to another open seat by tapping its pod. */
export async function sitAt(page: Page, seatId: string): Promise<void> {
  const pod = page.locator(
    `[data-testid="seat-pod"][data-seat-id="${seatId}"]`
  );
  await pod.locator("visible=true").first().click();
  await expect(
    page.locator(`[data-testid="seat-pod"].is-mine[data-seat-id="${seatId}"]`)
  ).not.toHaveCount(0, { timeout: 15000 });
}

/**
 * From Home: Play opens a table for the family with this player in the first
 * seat, or in `seatId` after moving there, dealt from `seed` when given, and
 * waits at it. Returns the game id.
 */
export async function openFamilyTable(
  page: Page,
  options: { rulesId?: string; seed?: string; seatId?: string } = {}
): Promise<string> {
  await goToLobby(page);
  await openGame(page, options.rulesId ?? DEFAULT_RULES_ID);
  if (options.seed) {
    await page.getByText("Play a particular deal").click();
    await page.locator("#game-seed").fill(options.seed);
  }
  await page.getByTestId("play").click();
  await expect(page.getByTestId("fill-with-bots")).toBeVisible({
    timeout: 15000,
  });
  if (options.seatId) await sitAt(page, options.seatId);
  return gameIdOf(page);
}

/**
 * From a game's sheet: Play, and when the table waits for people, fills its
 * seats with bots, as for a game against bots.
 */
export async function playWithBots(page: Page): Promise<void> {
  await page.getByTestId("play").click();
  await expect(page.getByTestId("game-table")).toBeVisible({ timeout: 15000 });
  if (await page.getByTestId("fill-with-bots").isVisible()) {
    await fillWithBots(page);
  }
}

/**
 * Opens a table by its address: someone without a seat sits in its first
 * free seat, then moves to `seatId` when given.
 */
export async function joinTable(
  page: Page,
  gameId: string,
  options: { rulesId?: string; seatId?: string } = {}
): Promise<void> {
  await page.goto("/");
  await joinFamily(page);
  await page.goto(`/${options.rulesId ?? DEFAULT_RULES_ID}/${gameId}`);
  await expect(page.getByTestId("game-table")).toBeVisible({ timeout: 15000 });
  if (options.seatId) await sitAt(page, options.seatId);
}

/** Gives the table's open seats to bots; the table then deals by itself. */
export async function fillWithBots(page: Page): Promise<void> {
  await page.getByTestId("fill-with-bots").click();
  await expect(page.getByTestId("fill-with-bots")).toHaveCount(0, {
    timeout: 15000,
  });
}

/**
 * Waits until the table has shown every state it received and nothing is
 * animating, so a click lands on what the player sees and no deal or move in
 * flight changes the screen underneath the test. The presenter's "settled"
 * alone is not enough: the phone table's first frame is laid out before it
 * has measured itself, and piles then ease into their size.
 */
export async function waitForSettledTable(page: Page): Promise<void> {
  await expect(page.getByTestId("game-table")).toHaveAttribute(
    "data-table-settled",
    "true",
    { timeout: 30000 }
  );
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="game-table"]')
        ?.getAttribute("data-table-settled") === "true" &&
      !document.querySelector(".role-table:not([data-measured])") &&
      !document
        .getAnimations()
        .some(
          (animation) =>
            animation.playState === "running" &&
            animation.effect?.getComputedTiming().iterations !== Infinity
        ),
    undefined,
    { timeout: 30000 }
  );
}

/**
 * Chooses a card by clicking it until it is chosen. A click while a view
 * transition starts goes to the document, not the card, and is lost.
 */
export async function chooseCard(card: Locator): Promise<void> {
  await expect(async () => {
    if ((await card.getAttribute("data-selected")) !== "true") {
      await card.click({ position: { x: 8, y: 8 }, force: true });
    }
    await expect(card).toHaveAttribute("data-selected", "true", {
      timeout: 1000,
    });
  }).toPass({ timeout: 30000 });
}

/**
 * Waits for running View Transitions to end. Chromium can abort a navigation
 * started while one is in flight (`net::ERR_ABORTED` or a hang), and the app
 * runs one for every menu change and card move.
 */
export async function waitForViewTransitions(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      !document
        .getAnimations()
        .some((animation) =>
          String(
            (animation.effect as KeyframeEffect | null)?.pseudoElement ?? ""
          ).startsWith("::view-transition")
        )
  );
}

/** Opens the in-game menu once the table has settled. */
export async function openGameMenu(page: Page): Promise<void> {
  await waitForSettledTable(page);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(menuBackToHome(page)).toBeVisible();
}

const menuBackToHome = (page: Page) =>
  page.getByTestId("game-menu").getByRole("button", { name: /Back to Home/ });

/** Leaves the game for Home through the in-game menu; the game is kept. */
export async function exitGameViaMenu(page: Page): Promise<void> {
  await openGameMenu(page);
  await menuBackToHome(page).click();
  await expect(page.getByRole("heading", { name: /AnyCard/i })).toBeVisible({
    timeout: 15000,
  });
}

export async function seedLocalStorage(
  page: Page,
  values: Record<string, unknown>
): Promise<void> {
  await page.addInitScript((entries) => {
    Object.entries(entries).forEach(([key, value]) => {
      window.localStorage.setItem(key, JSON.stringify(value));
    });
  }, values);
}

export async function simulateOffline(
  page: Page,
  context: BrowserContext
): Promise<void> {
  await context.setOffline(true);
  // Manually dispatch offline event since Playwright doesn't trigger it
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"));
  });
}

export async function simulateOnline(
  page: Page,
  context: BrowserContext
): Promise<void> {
  await context.setOffline(false);
  // Manually dispatch online event since Playwright doesn't trigger it
  await page.evaluate(() => {
    window.dispatchEvent(new Event("online"));
  });
}
